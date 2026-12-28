package io.taskflow;

import static io.taskflow.QueueStore.*;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class Dispatcher {
  private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(Dispatcher.class);
  private final String worker = "worker-" + java.util.UUID.randomUUID();
  private final ThreadPoolExecutor pool;
  private final Store store;
  private final QueueStore queue;
  private final Handlers handlers;
  private final Semaphore slots;
  private volatile boolean closing;

  Dispatcher(
      Store store, QueueStore queue, Handlers handlers, @Value("${workers:4}") int capacity) {
    this.queue = queue;
    this.store = store;
    this.handlers = handlers;
    slots = new Semaphore(capacity);
    pool =
        new ThreadPoolExecutor(
            capacity, capacity, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(capacity));
  }

  @Scheduled(fixedDelay = 150)
  synchronized void dispatch() {
    int available = slots.availablePermits();
    while (!closing && available-- > 0 && slots.tryAcquire()) {
      boolean handedOff = false;
      try {
        Claim claim = queue.claim(worker);
        if (claim == null) break;
        pool.execute(
            () -> {
              try {
                if (!queue.current(claim, worker)) return;
                if (!queue.finish(claim, handlers.invoke(claim), false))
                  log.info(
                      "Rejected stale result task={} attempt={} worker={}",
                      claim.id(),
                      claim.number(),
                      worker);
              } finally {
                slots.release();
              }
            });
        handedOff = true;
      } finally {
        if (!handedOff) slots.release();
      }
    }
  }

  @Scheduled(fixedDelay = 4000)
  void reconcile() {
    store
        .db()
        .update(
            """
insert into workers values(?,clock_timestamp(),?) on conflict(id) do update set heartbeat=clock_timestamp()
""",
            worker,
            pool.getMaximumPoolSize());
    store
        .db()
        .update(
            """
update tasks set lease=clock_timestamp()+interval '20 seconds'
where worker=? and status='RUNNING' and lease>clock_timestamp()
and exists(select from attempts where task=tasks.id and number=tasks.attempt
and started+((tasks.config->>'timeoutMs')::int+5000)*interval '1 millisecond'>clock_timestamp())
""",
            worker);
    for (var t :
        store.rows(
            "select id,run,attempt,config from tasks where status='RUNNING' and lease<=now() limit"
                + " 100")) {
      var c =
          new Claim(
              t.path("id").asLong(),
              t.path("run").asLong(),
              t.path("attempt").asInt(),
              store.parse(t.get("config").toString(), io.taskflow.domain.Workflow.Task.class),
              "{}");
      queue.finish(c, new Result(null, "Worker lease expired", true), true);
    }
  }

  @PreDestroy
  synchronized void stop() throws InterruptedException {
    closing = true;
    pool.shutdown();
    if (!pool.awaitTermination(10, TimeUnit.SECONDS)) {
      pool.shutdownNow();
      if (!pool.awaitTermination(3, TimeUnit.SECONDS))
        log.warn("Worker shutdown timed out; remaining leases will expire");
    }
    store.db().update("delete from workers where id=?", worker);
  }
}
