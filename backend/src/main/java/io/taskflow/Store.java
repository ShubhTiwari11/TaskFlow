package io.taskflow;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
record Store(JdbcTemplate db, ObjectMapper mapper) {
  private static final java.util.regex.Pattern SENSITIVE =
      java.util.regex.Pattern.compile(
          "(?is)password|secret|authorization|token|api.?key|cookie|credential|private.?key");

  <T> T parse(String text, Class<T> type) {
    try {
      return mapper
          .readerFor(type)
          .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
          .readValue(text);
    } catch (Exception e) {
      throw new IllegalArgumentException("Invalid JSON or task configuration");
    }
  }

  String json(Object value) {
    return mapper.valueToTree(value).toString();
  }

  List<ObjectNode> rows(String sql, Object... params) {
    return db.query(
        "select row_to_json(x) from (" + sql + ") x",
        (r, i) -> parse(r.getString(1), ObjectNode.class),
        params);
  }

  ObjectNode one(String sql, Object... params) {
    var list = rows(sql, params);
    if (list.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Record not found");
    return list.getFirst();
  }

  static String hash(String value) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (java.security.NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  static JsonNode clean(JsonNode node) {
    if (node instanceof ObjectNode o) {
      for (var entry : o.properties()) {
        if (SENSITIVE.matcher(entry.getKey()).find())
          entry.setValue(TextNode.valueOf("[redacted]"));
        else clean(entry.getValue());
      }
    } else if (node.isArray()) node.forEach(Store::clean);
    return node;
  }
}
