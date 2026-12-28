package io.taskflow;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

class PayloadTest {
  private final ObjectMapper mapper = new ObjectMapper();

  @Test
  void trailingJsonIsNotSilentlyDiscarded() {
    assertThrows(
        IllegalArgumentException.class,
        () ->
            new Store(null, mapper).parse("{} {}", com.fasterxml.jackson.databind.JsonNode.class));
  }

  @Test
  void devDestinationsStayLocalAndAreInertOutsideDev() {
    var env =
        new org.springframework.mock.env.MockEnvironment()
            .withProperty("taskflow.dev-endpoints", "http://169.254.169.254:80/metadata");
    var admin = java.util.UUID.randomUUID().toString();
    assertDoesNotThrow(() -> new Access(null, env, admin));
    env.setActiveProfiles("dev");
    assertThrows(IllegalArgumentException.class, () -> new Access(null, env, admin));
  }

  @Test
  void nestedCredentialsWithUnusualSeparators() {
    var data = mapper.createArrayNode();
    data.addObject().put("header\nAuthorization", "sensitive").put("api_key", "sensitive");
    assertFalse(Store.clean(data).toString().contains("sensitive"));
  }
}
