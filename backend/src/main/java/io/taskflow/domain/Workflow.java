package io.taskflow.domain;

import java.util.*;

public record Workflow(String name, List<Task> tasks) {
  public enum Type {
    NO_OP,
    DELAY,
    HTTP_REQUEST,
    JSON_TRANSFORM
  }

  public record Task(
      String key,
      Type type,
      List<String> dependsOn,
      int retries,
      int delayMs,
      int timeoutMs,
      String integration,
      String source,
      String operation) {
    public Task {
      dependsOn = dependsOn == null ? List.of() : List.copyOf(dependsOn);
      if (key == null || !key.matches("[\\w.-]{1,64}") || type == null)
        throw new IllegalArgumentException(
            "Task needs a unique key (letters, numbers, . _ -) and type");
      if (timeoutMs == 0) timeoutMs = 30000;
      if (timeoutMs < 1
          || timeoutMs > 120000
          || retries < 0
          || retries > 8
          || delayMs < 0
          || delayMs > 120000) throw new IllegalArgumentException("Invalid limits for " + key);
      if (source != null && !source.isBlank() && !dependsOn.contains(source))
        throw new IllegalArgumentException("Input must reference a direct prerequisite of " + key);
      if (type == Type.HTTP_REQUEST && (integration == null || integration.isBlank()))
        throw new IllegalArgumentException("Select a destination for " + key);
      if (type == Type.JSON_TRANSFORM
          && !Set.of("WRAP", "KEYS", "COUNT").contains(Objects.toString(operation, "")))
        throw new IllegalArgumentException("Choose WRAP, KEYS or COUNT");
    }
  }

  public Workflow {
    if (name == null
        || name.isBlank()
        || name.length() > 100
        || tasks == null
        || tasks.isEmpty()
        || tasks.size() > 10000)
      throw new IllegalArgumentException("Provide a name and 1–10000 tasks");
    tasks = List.copyOf(tasks);
  }

  public record Graph(Map<String, List<String>> children, List<String> roots, List<String> order) {}

  public Graph validate() {
    Map<String, List<String>> children = new LinkedHashMap<>();
    Map<String, Integer> degree = new HashMap<>();
    var roots = new ArrayList<String>();
    for (Task t : tasks) {
      if (children.put(t.key, new ArrayList<>()) != null)
        throw new IllegalArgumentException("Duplicate task: " + t.key);
      degree.put(t.key, t.dependsOn.size());
      if (t.dependsOn.isEmpty()) roots.add(t.key);
    }
    for (Task t : tasks) {
      var seen = new HashSet<String>();
      for (String p : t.dependsOn) {
        if (p.equals(t.key)) throw new IllegalArgumentException("Self dependency: " + p);
        if (!seen.add(p)) throw new IllegalArgumentException("Duplicate dependency: " + p);
        if (!children.containsKey(p))
          throw new IllegalArgumentException("Unknown dependency: " + p);
        children.get(p).add(t.key);
      }
    }
    var queue = new ArrayDeque<>(roots);
    var order = new ArrayList<String>();
    while (!queue.isEmpty()) {
      String parent = queue.remove();
      order.add(parent);
      for (String child : children.get(parent))
        if (degree.merge(child, -1, Integer::sum) == 0) queue.add(child);
    }
    if (order.size() != tasks.size())
      throw new IllegalArgumentException("Cycle detected in workflow");
    children.replaceAll((k, v) -> List.copyOf(v));
    return new Graph(Collections.unmodifiableMap(children), List.copyOf(roots), List.copyOf(order));
  }
}
