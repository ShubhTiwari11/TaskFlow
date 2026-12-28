package io.taskflow;

import static io.taskflow.QueueStore.*;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import java.util.concurrent.*;
import okhttp3.*;
import org.springframework.stereotype.Component;

@Component
class Handlers {
  private final OkHttpClient demo =
      new OkHttpClient.Builder()
          .followRedirects(false)
          .proxy(java.net.Proxy.NO_PROXY)
          .retryOnConnectionFailure(false)
          .readTimeout(0, TimeUnit.MILLISECONDS)
          .writeTimeout(0, TimeUnit.MILLISECONDS)
          .build();
  private final OkHttpClient client = demo.newBuilder().dns(Access::resolve).build();
  private final Access access;
  private final Store store;

  Handlers(Access access, Store store) {
    this.access = access;
    this.store = store;
  }

  Result invoke(Claim c) {
    var task = c.task();
    try {
      return switch (task.type()) {
        case NO_OP -> new Result(c.input(), null, false);
        case DELAY -> {
          Thread.sleep(Math.min(task.delayMs(), task.timeoutMs()));
          yield task.delayMs() > task.timeoutMs()
              ? new Result(null, "Timeout", true)
              : new Result(c.input(), null, false);
        }
        case JSON_TRANSFORM -> {
          var input = store.parse(c.input(), JsonNode.class);
          Object value =
              switch (task.operation()) {
                case "KEYS" -> input.properties().stream().map(Map.Entry::getKey).toList();
                case "COUNT" -> input.size();
                default -> Map.of("value", input);
              };
          yield new Result(store.json(value), null, false);
        }
        case HTTP_REQUEST -> send(c);
      };
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return new Result(null, "Interrupted", true);
    } catch (java.io.InterruptedIOException e) {
      return new Result(null, "HTTP timeout", true);
    } catch (java.io.IOException e) {
      return new Result(null, "HTTP transport failure", true);
    } catch (RuntimeException e) {
      return new Result(null, "Invalid destination or response JSON", false);
    }
  }

  private Result send(Claim c) throws java.io.IOException {
    var destination = access.destination(c.task().integration());
    var request =
        new Request.Builder()
            .url(destination.toString())
            .header("X-Correlation-ID", "run-" + c.run())
            .header("Idempotency-Key", c.run() + ":" + c.task().key())
            // A 503 with Retry-After: 0 otherwise triggers an invisible OkHttp replay.
            // Every replay must go through the persisted retry budget.
            .post(
                new RequestBody() {
                  public boolean isOneShot() {
                    return true;
                  }

                  public MediaType contentType() {
                    return MediaType.get("application/json");
                  }

                  public void writeTo(okio.BufferedSink sink) throws java.io.IOException {
                    sink.writeUtf8(c.input());
                  }
                })
            .build();
    var call = (destination.getScheme().equals("https") ? client : demo).newCall(request);
    call.timeout().timeout(c.task().timeoutMs(), TimeUnit.MILLISECONDS);
    try (var response = call.execute()) {
      int code = response.code();
      if (code < 200 || code >= 300)
        return new Result(null, "HTTP " + code, code == 408 || code == 429 || code >= 500);
      byte[] bytes = response.body().byteStream().readNBytes(65537);
      if (bytes.length > 65536) return new Result(null, "Response exceeds 64 KiB", false);
      var body =
          store.parse(new String(bytes, java.nio.charset.StandardCharsets.UTF_8), JsonNode.class);
      return new Result(Store.clean(body).toString(), null, false);
    }
  }
}
