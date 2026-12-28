package io.taskflow;

import io.taskflow.domain.Workflow.Task;
import java.util.*;
import java.util.concurrent.ThreadLocalRandom;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class QueueStore {
  record Claim(long id, long run, int number, Task task, String input) {}

  record Result(String output, String error, boolean retry) {}

  private final Store s;
  private final JdbcTemplate db;

  QueueStore(Store s) {
    this.s = s;
    db = s.db();
  }

  @Transactional
  public Claim claim(String worker) {
    var candidates =
        s.rows(
            """
            select t.id,t.run,t.attempt+1 as n,t.config,coalesce(p.output,r.input) as input
            from tasks t join runs r on r.id=t.run
            left join tasks p on p.run=t.run and p.key=t.config->>'source'
            where t.status='READY' and t.due<=now() and r.status='RUNNING'
            order by t.due,t.id limit 1 for update of t skip locked
            """);
    if (candidates.isEmpty()) return null;
    var row = candidates.getFirst();
    var claim =
        new Claim(
            row.get("id").asLong(),
            row.get("run").asLong(),
            row.get("n").asInt(),
            s.parse(row.get("config").toString(), Task.class),
            row.get("input").toString());
    db.update(
        """
update tasks set status='RUNNING',started=coalesce(started,clock_timestamp()),
worker=?,lease=clock_timestamp()+interval '20 seconds',attempt=attempt+1,error=null where id=?
""",
        worker,
        claim.id);
    db.update(
        "insert into attempts(task,number,worker) values (?,?,?)", claim.id, claim.number, worker);
    return claim;
  }

  // A cancelled or expired claim must not start a new side effect on pool handoff.
  boolean current(Claim c, String worker) {
    return Boolean.TRUE.equals(
        db.queryForObject(
            """
            select exists(select from tasks where id=? and run=? and attempt=? and worker=?
            and status='RUNNING' and lease>clock_timestamp())
            """,
            Boolean.class,
            c.id,
            c.run,
            c.number,
            worker));
  }

  @Transactional
  public boolean finish(Claim c, Result result, boolean expired) {
    // Serialize siblings only while publishing state. The last parent sees all earlier commits.
    if (s.rows("select id from runs where id=? and status='RUNNING' for update", c.run).isEmpty())
      return false;
    boolean ok = result.error == null;
    boolean retry = !ok && result.retry && c.number <= c.task.retries();
    String state = ok ? "SUCCEEDED" : retry ? "READY" : "FAILED";
    long backoff = retry ? ThreadLocalRandom.current().nextLong(500, 1001) << (c.number - 1) : 0;
    if (db.update(
            """
update tasks set status=?,output=?::jsonb,error=?,worker=null,lease=null,
due=clock_timestamp()+? * interval '1 millisecond',finished=case when ? then null else clock_timestamp() end
where id=? and attempt=? and status='RUNNING' and (lease<=clock_timestamp())=?
""",
            state,
            result.output,
            result.error,
            backoff,
            retry,
            c.id,
            c.number,
            expired)
        == 0) return false;
    db.update(
        "update attempts set status=?,finished=clock_timestamp(),error=? where task=? and number=?",
        expired ? "LEASE_EXPIRED" : ok ? "SUCCEEDED" : "FAILED",
        result.error,
        c.id,
        c.number);
    if (retry) return true;
    if (!ok) {
      stop(db, c.run, "SKIPPED");
      db.update("update runs set status='FAILED',finished=clock_timestamp() where id=?", c.run);
      return true;
    }
    db.update(
        """
        update tasks t set status='READY',due=clock_timestamp()
        where run=? and status='PENDING' and (config->'dependsOn') ?? ?
        and not exists(select from jsonb_array_elements_text(t.config->'dependsOn') dep
          join tasks p on p.run=t.run and p.key=dep where p.status<>'SUCCEEDED')
        """,
        c.run,
        c.task.key());
    db.update(
        """
        update runs set status='COMPLETED',finished=clock_timestamp() where id=?
        and not exists(select from tasks where run=? and status<>'SUCCEEDED')
        """,
        c.run,
        c.run);
    return true;
  }

  static void stop(JdbcTemplate db, long run, String pending) {
    db.update(
        """
update tasks set status=case when status='RUNNING' then 'CANCELLED' else ? end,
finished=clock_timestamp(),lease=null,worker=null where run=? and status in ('PENDING','READY','RUNNING')
""",
        pending,
        run);
    db.update(
        """
        update attempts set status='CANCELLED',finished=clock_timestamp()
        where task in (select id from tasks where run=?) and status='RUNNING'
        """,
        run);
  }
}
