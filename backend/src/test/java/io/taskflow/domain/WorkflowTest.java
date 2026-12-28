package io.taskflow.domain;

import static io.taskflow.domain.Workflow.*;
import static org.junit.jupiter.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;

class WorkflowTest {
  Task node(String key, String... parents) {
    return new Task(key, Type.NO_OP, List.of(parents), 0, 0, 0, null, null, null);
  }

  @Test
  void stableDiamondAndDisconnected() {
    var graph =
        new Workflow(
                "test",
                List.of(node("a"), node("z"), node("d", "b", "c"), node("c", "a"), node("b", "a")))
            .validate();
    assertEquals(List.of("a", "z"), graph.roots());
    assertEquals(List.of("a", "z", "c", "b", "d"), graph.order());
  }

  @Test
  void invalid() {
    for (var tasks :
        List.of(
            List.of(node("a", "b"), node("b", "a")),
            List.of(node("a", "a")),
            List.of(node("a", "b")),
            List.of(node("a"), node("a")),
            List.of(node("a"), node("b", "a", "a"))))
      assertThrows(IllegalArgumentException.class, () -> new Workflow("bad", tasks).validate());
  }

  @Test
  void deepChain() {
    var tasks = new ArrayList<Task>();
    tasks.add(node("0"));
    for (int i = 1; i < 10000; i++) tasks.add(node("" + i, "" + (i - 1)));
    assertEquals("9999", new Workflow("deep", tasks).validate().order().getLast());
  }
}
