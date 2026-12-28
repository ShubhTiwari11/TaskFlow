package io.taskflow;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.test.context.*;
import org.testcontainers.containers.PostgreSQLContainer;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class EngineTest {
  static final String token = UUID.randomUUID().toString();

  @DynamicPropertySource
  static void postgres(DynamicPropertyRegistry r) {
    r.add("ADMIN_TOKEN", () -> token);
    String local = System.getenv("TEST_DB");
    if (local != null) {
      String schema = "test_" + UUID.randomUUID().toString().replace("-", "");
      r.add("spring.datasource.url", () -> local + "?currentSchema=" + schema);
      r.add("spring.flyway.schemas", () -> schema);
    } else {
      var pg = new PostgreSQLContainer<>("postgres:17-alpine");
      pg.start();
      r.add("spring.datasource.url", pg::getJdbcUrl);
      r.add("spring.datasource.username", pg::getUsername);
      r.add("spring.datasource.password", pg::getPassword);
    }
  }

  @Autowired TestRestTemplate client;
  @Autowired Store s;
  @Autowired QueueStore queue;
  @Autowired Dispatcher dispatcher;
  @Autowired org.springframework.transaction.support.TransactionTemplate tx;

  ResponseEntity<JsonNode> request(String path, String body, String key) {
    var headers = new HttpHeaders();
    headers.setBearerAuth(token);
    headers.setContentType(MediaType.APPLICATION_JSON);
    if (key != null) headers.add("Idempotency-Key", key);
    return client.exchange(
        "/api/v1/" + path,
        body == null ? HttpMethod.GET : HttpMethod.POST,
        new HttpEntity<>(body, headers),
        JsonNode.class);
  }

  JsonNode api(String path, String body) {
    var response = request(path, body, null);
    assertEquals(200, response.getStatusCode().value(), response.toString());
    return response.getBody();
  }

  @Test
  void diamond() throws Exception {
    assertEquals(
        401, client.getForEntity("/api/v1/overview", String.class).getStatusCode().value());
    String spec =
        """
        {"name":"diamond","tasks":[{"key":"root","type":"NO_OP"},
        {"key":"left","type":"DELAY","delayMs":600,"dependsOn":["root"]},
        {"key":"right","type":"DELAY","delayMs":600,"dependsOn":["root"]},
        {"key":"join","type":"NO_OP","dependsOn":["left","right"]}]}
        """;
    assertEquals(4, api("validate", spec).get("order").size());
    long id = api("workflows", spec).get("id").asLong();
    String body = "{\"workflow\":" + id + ",\"input\":{\"password\":\"sensitive\"}}";
    var run = request("executions", body, "repeat").getBody();
    assertEquals(run, request("executions", body, "repeat").getBody());
    assertEquals(
        409,
        request("executions", body.replace("sensitive", "new"), "repeat").getStatusCode().value());
    String path = "executions/" + run.get("id");
    org.awaitility.Awaitility.await()
        .atMost(8, TimeUnit.SECONDS)
        .until(() -> "COMPLETED".equals(api(path, null).path("status").asText()));
    var details = api(path, null);
    assertFalse(details.toString().contains("sensitive"));
    var tasks = details.get("tasks");
    for (int i = 1; i <= 2; i++) {
      assertTrue(time(tasks.get(i), "started").isBefore(time(tasks.get(3 - i), "finished")));
      assertFalse(time(tasks.get(3), "started").isBefore(time(tasks.get(i), "finished")));
    }
    assertEquals(1, api("tasks/" + tasks.get(3).get("id") + "/attempts", null).size());
  }

  Instant time(JsonNode t, String key) {
    return java.time.OffsetDateTime.parse(t.path(key).asText()).toInstant();
  }

  @Test
  void safeDestinations() {
    for (String host :
        List.of(
            "localhost", "127.0.0.1", "169.254.169.254", "10.1.1.1", "[::1]", "100.100.100.200"))
      assertFalse(Access.safe("https://" + host + "/"));
  }

  @Test
  void versionsCancellationAndCredentials() {
    String spec =
        """
        {"name":"test","tasks":[{"key":"wait","type":"DELAY","delayMs":3500}]}
        """;
    var id = api("workflows", spec).get("id");
    String path = "workflows/" + id;
    api(path + "/versions", spec.replace("test", "changed"));
    assertEquals(2, api(path, null).size());
    assertTrue(api("workflows?status=ACTIVE", null).isArray());
    var secret = api("admin/keys", "{\"name\":\"client\"}").get("secret").asText();
    var settings = api("admin/settings", null);
    assertFalse(settings.toString().contains(secret));
    var headers = new HttpHeaders();
    headers.setBearerAuth(secret);
    headers.setContentType(MediaType.APPLICATION_JSON);
    headers.add("Idempotency-Key", "scoped");
    String body = "{\"workflow\":" + id + ",\"version\":1}";
    var run =
        client
            .exchange(
                "/api/v1/executions",
                HttpMethod.POST,
                new HttpEntity<>(body, headers),
                JsonNode.class)
            .getBody();
    var other = request("executions", body, "scoped").getBody();
    assertNotEquals(run.get("id"), other.get("id"));
    assertEquals("test", api("executions/" + run.get("id"), null).path("name").asText());
    for (var item : List.of(run, other)) {
      var url = "executions/" + item.get("id");
      api(url + "/cancel", "{}");
      assertEquals("CANCELLED", api(url, null).path("status").asText());
    }
    assertEquals(
        403,
        client
            .exchange(
                "/api/v1/admin/settings", HttpMethod.GET, new HttpEntity<>(headers), String.class)
            .getStatusCode()
            .value());
    var admin = new HttpHeaders();
    admin.setBearerAuth(token);
    client.exchange(
        "/api/v1/admin/keys/" + settings.get("keys").get(0).get("id"),
        HttpMethod.DELETE,
        new HttpEntity<>(admin),
        String.class);
    assertEquals(
        401,
        client
            .exchange("/api/v1/overview", HttpMethod.GET, new HttpEntity<>(headers), String.class)
            .getStatusCode()
            .value());
  }

  @Test
  void racingClaimsAndSynchronizedCompletions() throws Exception {
    // Only the contenders below should poll this test's READY rows.
    synchronized (dispatcher) {
      var def =
          api(
              "workflows",
              """
              {"name":"race","tasks":[{"key":"a","type":"NO_OP"},{"key":"b","type":"NO_OP"},
              {"key":"join","type":"NO_OP","dependsOn":["a","b"]}]}
              """);
      var run = api("executions", "{\"workflow\":" + def.get("id") + "}").get("id");
      try (var pool = Executors.newFixedThreadPool(6)) {
        var barrier = new CyclicBarrier(6);
        List<Future<QueueStore.Claim>> claims = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
          String worker = "contender-" + i;
          claims.add(
              pool.submit(
                  () -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return queue.claim(worker);
                  }));
        }
        var parents = new ArrayList<QueueStore.Claim>();
        for (var future : claims) {
          var c = future.get(8, TimeUnit.SECONDS);
          if (c != null) parents.add(c);
        }
        assertEquals(2, parents.size());
        assertNotEquals(parents.getFirst().id(), parents.getLast().id());
        var finish = new CyclicBarrier(2);
        var done =
            parents.stream()
                .map(
                    c ->
                        pool.submit(
                            () -> {
                              finish.await(5, TimeUnit.SECONDS);
                              return queue.finish(
                                  c, new QueueStore.Result("{}", null, false), false);
                            }))
                .toList();
        for (var result : done) assertTrue(result.get(8, TimeUnit.SECONDS));
        var join = queue.claim("winner");
        assertEquals("join", join.task().key());
        assertTrue(queue.current(join, "winner"));
        assertNull(queue.claim("duplicate"));
        api("executions/" + run + "/cancel", "{}");
        assertFalse(queue.current(join, "winner"));
        assertFalse(queue.finish(join, new QueueStore.Result("{}", null, false), false));
        assertEquals(
            "CANCELLED",
            api("tasks/" + join.id() + "/attempts", null).get(0).get("status").asText());
      }
    }
  }

  @Test
  void recovery() throws Exception {
    long id =
        api(
                "workflows",
                """
{"name":"recover","tasks":[{"key":"work","type":"DELAY","delayMs":2000,"retries":1}]}
""")
            .get("id")
            .asLong();
    long run = api("executions", "{\"workflow\":" + id + "}").get("id").asLong();
    org.awaitility.Awaitility.await()
        .until(
            () ->
                s.one("select status from tasks where run=?", run)
                    .get("status")
                    .asText()
                    .equals("RUNNING"));
    var row = s.one("select id,config from tasks where run=?", run);
    var c =
        new QueueStore.Claim(
            row.get("id").asLong(),
            run,
            1,
            s.parse(row.get("config").toString(), io.taskflow.domain.Workflow.Task.class),
            "{}");
    tx.executeWithoutResult(
        status -> {
          assertEquals(
              1,
              s.db()
                  .update(
                      "update tasks set lease=now()-interval '1 second' where run=? and"
                          + " status='RUNNING'",
                      run));
          assertNull(queue.claim("other"));
          assertTrue(queue.finish(c, new QueueStore.Result(null, "Expired", true), true));
        });
    org.awaitility.Awaitility.await()
        .until(
            () -> s.one("select attempt from tasks where run=?", run).get("attempt").asInt() == 2);
    assertFalse(queue.finish(c, new QueueStore.Result("{}", null, false), false));
    org.awaitility.Awaitility.await()
        .until(() -> "COMPLETED".equals(api("executions/" + run, null).path("status").asText()));
  }
}
