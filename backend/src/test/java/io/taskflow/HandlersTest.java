package io.taskflow;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import io.taskflow.domain.Workflow.*;
import java.net.*;
import java.util.*;
import org.junit.jupiter.api.*;

class HandlersTest {
  @Test
  void httpContract() throws Exception {
    HttpServer service = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    var access = mock(Access.class);
    URI url = URI.create("http://127.0.0.1:" + service.getAddress().getPort() + "/");
    when(access.destination("test")).thenReturn(url);
    var codes = new ArrayDeque<>(List.of(503, 200, 400, 302, 200));
    var keys = new java.util.concurrent.CopyOnWriteArrayList<String>();
    service.createContext(
        "/",
        exchange -> {
          var headers = exchange.getRequestHeaders();
          keys.add(
              headers.getFirst("Idempotency-Key") + ":" + headers.getFirst("X-Correlation-ID"));
          int code = codes.remove();
          if (code == 503) exchange.getResponseHeaders().add("Retry-After", "0");
          if (code == 302) exchange.getResponseHeaders().add("Location", url.toString());
          byte[] bytes =
              codes.isEmpty() ? new byte[65537] : "{\"token\":\"private\",\"ok\":true}".getBytes();
          exchange.sendResponseHeaders(code, bytes.length);
          try (var body = exchange.getResponseBody()) {
            body.write(bytes);
          }
        });
    service.start();
    try {
      var handlers = new Handlers(access, new Store(null, new ObjectMapper()));
      var task = new Task("post", Type.HTTP_REQUEST, List.of(), 1, 0, 5000, "test", null, null);
      var first = new QueueStore.Claim(1, 42, 1, task, "{}");
      assertTrue(handlers.invoke(first).retry());
      var response = handlers.invoke(new QueueStore.Claim(1, 42, 2, task, "{}"));
      assertEquals("{\"token\":\"[redacted]\",\"ok\":true}", response.output());
      assertEquals(List.of("42:post:run-42", "42:post:run-42"), keys);
      assertFalse(handlers.invoke(first).retry());
      assertEquals("HTTP 302", handlers.invoke(first).error());
      assertEquals("Response exceeds 64 KiB", handlers.invoke(first).error());
    } finally {
      service.stop(0);
    }
  }
}
