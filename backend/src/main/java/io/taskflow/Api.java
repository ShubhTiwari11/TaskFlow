package io.taskflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import io.taskflow.domain.Workflow;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.security.Principal;
import java.util.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1")
class Api {
  private final Definitions definitions;
  private final Store s;
  private final JdbcTemplate db;

  Api(Definitions definitions, Store store) {
    this.definitions = definitions;
    this.s = store;
    db = s.db();
  }

  @PostMapping("/validate")
  public Workflow.Graph validate(@RequestBody Workflow spec) {
    var graph = spec.validate();
    for (var task : spec.tasks())
      if (task.type() == Workflow.Type.HTTP_REQUEST)
        s.one("select name from destinations where name=?", task.integration());
    return graph;
  }

  @PostMapping("/workflows")
  @Transactional
  public Object create(@RequestBody Workflow spec) {
    return version(
        db.queryForObject("insert into workflows default values returning id", Long.class), spec);
  }

  @PostMapping("/workflows/{id}/versions")
  @Transactional
  public Object version(@PathVariable long id, @RequestBody Workflow spec) {
    validate(spec);
    s.one("select id from workflows where id=? and not archived for update", id);
    var d = new Definition();
    d.workflow = id;
    d.version =
        definitions.findFirstByWorkflowOrderByVersionDesc(id).map(old -> old.version + 1).orElse(1);
    d.spec = spec;
    definitions.saveAndFlush(d);
    return Map.of("id", id, "version", d.version);
  }

  @GetMapping("/workflows")
  public Object list(
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "0") @Min(0) int page,
      @RequestParam(defaultValue = "") @Pattern(regexp = "ACTIVE|ARCHIVED|") String status) {
    return s.rows(
        """
select * from (select distinct on(w.id) w.id,w.archived,w.revision,d.spec,d.version,d.created
from workflows w join definitions d on d.workflow=w.id order by w.id,d.version desc) x
where spec->>'name' ilike ? and (?='' or archived=(?='ARCHIVED')) order by created desc limit 50 offset ?
""",
        "%" + q + "%",
        status,
        status,
        page * 50L);
  }

  @GetMapping("/workflows/{id}")
  public Object versions(@PathVariable long id) {
    return s.rows(
        "select workflow as id,spec,version,created from definitions where workflow=? order by"
            + " version desc",
        id);
  }

  @PutMapping("/workflows/{id}/archive")
  public void archive(
      @PathVariable long id, @RequestParam boolean archived, @RequestParam long revision) {
    if (db.update(
            "update workflows set archived=?,revision=revision+1 where id=? and revision=?",
            archived,
            id,
            revision)
        == 0)
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Refresh workflow and try again");
  }

  record Start(@Positive long workflow, Integer version, JsonNode input) {}

  @PostMapping("/executions")
  @Transactional
  public Object start(
      @Valid @RequestBody Start request,
      Principal principal,
      @RequestHeader(value = "Idempotency-Key", required = false) @Size(min = 1, max = 128)
          String token) {
    String consumer = principal.getName(), hash = Store.hash(s.json(request));
    if (token != null) {
      db.queryForList("select pg_advisory_xact_lock(hashtext(?))", consumer + ":" + token);
      var existing =
          s.rows("select id,request_hash from runs where consumer=? and token=?", consumer, token);
      if (!existing.isEmpty()) {
        var old = existing.getFirst();
        if (!hash.equals(old.path("request_hash").asText()))
          throw new ResponseStatusException(
              HttpStatus.CONFLICT, "Idempotency key reused with different payload");
        return Map.of("id", old.get("id"));
      }
    }
    s.one("select id from workflows where id=? and not archived for share", request.workflow);
    var def =
        (request.version == null
                ? definitions.findFirstByWorkflowOrderByVersionDesc(request.workflow)
                : definitions.findByWorkflowAndVersion(request.workflow, request.version))
            .orElseThrow(() -> new IllegalArgumentException("Unknown version"));
    var input =
        request.input == null ? JsonNodeFactory.instance.objectNode() : Store.clean(request.input);
    if (input.toString().length() > 65536)
      throw new IllegalArgumentException("Input exceeds limit");
    long run =
        db.queryForObject(
            """
insert into runs(definition,input,consumer,token,request_hash) values (?,?::jsonb,?,?,?) returning id
""",
            Long.class,
            def.id,
            input.toString(),
            consumer,
            token,
            hash);
    db.update(
        """
insert into tasks(run,key,config,status)
select ?,node->>'key',node,case when jsonb_array_length(node->'dependsOn')=0 then 'READY' else 'PENDING' end
from definitions,jsonb_array_elements(spec->'tasks') node where id=?
""",
        run,
        def.id);
    return Map.of("id", run);
  }

  @GetMapping("/executions")
  public Object history(
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "") String status,
      @RequestParam(defaultValue = "0") @Min(0) int page,
      @RequestParam(defaultValue = "15") @Min(1) @Max(100) int size) {
    return s.rows(
        """
        select * from history where (name ilike ? or id::text=?) and (?='' or status=?)
        order by id desc limit ? offset ?
        """,
        "%" + q + "%",
        q,
        status,
        status,
        size,
        (long) page * size);
  }

  @GetMapping("/executions/{id}")
  @Transactional(
      readOnly = true,
      isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
  public Object details(@PathVariable long id) {
    var result = s.one("select h.*,r.input from history h join runs r using(id) where id=?", id);
    result.set(
        "tasks",
        s.mapper()
            .valueToTree(
                s.rows(
                    """
select id,key,config,status,attempt,due,started,finished,output,error from tasks where run=? order by id
""",
                    id)));
    return result;
  }

  @GetMapping("/tasks/{id}/attempts")
  public Object attempts(@PathVariable long id) {
    return s.rows("select * from attempts where task=? order by number desc", id);
  }

  @PostMapping("/executions/{id}/cancel")
  @Transactional
  public void cancel(@PathVariable long id) {
    if (db.update(
            "update runs set status='CANCELLED',finished=clock_timestamp() where id=? and"
                + " status='RUNNING'",
            id)
        == 1) QueueStore.stop(db, id, "CANCELLED");
  }

  @GetMapping("/overview")
  public Object overview(@RequestParam(defaultValue = "0") @Min(0) @Max(720) int hours) {
    var data =
        s.one(
            """
select (select count(*) from workflows where not archived) workflows,
count(*) filter(where status='RUNNING') running,count(*) filter(where status='FAILED') failed,
count(*) filter(where status='COMPLETED') completed,count(*) filter(where status='CANCELLED') cancelled,
round(100.0*count(*) filter(where status='COMPLETED')/nullif(count(*) filter(where status in ('FAILED','COMPLETED')),0),1) success
from runs
""");
    data.set(
        "volume",
        s.mapper()
            .valueToTree(
                s.rows(
                    """
with bounds as (select case when ?=0 then coalesce(min(started),now()-interval '24 hours')
  else now()-? * interval '1 hour' end lo,
  case when ?=0 then coalesce(max(started),now())+interval '1 second' else now() end hi from runs),
buckets as (select lo+(hi-lo)*i/24 as stamp,lo+(hi-lo)*(i+1)/24 as stop
  from bounds, generate_series(0,23) i)
select stamp,count(id) total,count(*) filter(where status='COMPLETED') completed,
  count(*) filter(where status='FAILED') failed
from buckets left join runs on started>=stamp and started<stop group by stamp order by stamp
""",
                    hours,
                    hours,
                    hours)));
    data.set(
        "workers",
        s.mapper()
            .valueToTree(
                s.rows(
                    """
                    select w.*,heartbeat>now()-interval '15 seconds' healthy,
                    (select count(*) from tasks where worker=w.id and status='RUNNING') active
                    from workers w order by heartbeat desc limit 50
                    """)));
    return data;
  }
}

@RestControllerAdvice
class Errors {
  @ExceptionHandler({
    IllegalArgumentException.class,
    HttpMessageNotReadableException.class,
    MethodArgumentNotValidException.class,
    org.springframework.web.method.annotation.HandlerMethodValidationException.class,
    DataIntegrityViolationException.class,
    ResponseStatusException.class
  })
  ProblemDetail error(Exception e) {
    if (e instanceof ResponseStatusException r)
      return ProblemDetail.forStatusAndDetail(r.getStatusCode(), r.getReason());
    if (e instanceof DataIntegrityViolationException)
      return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Duplicate or invalid record");
    Throwable cause = org.springframework.core.NestedExceptionUtils.getMostSpecificCause(e);
    return ProblemDetail.forStatusAndDetail(
        HttpStatus.BAD_REQUEST,
        cause instanceof IllegalArgumentException
            ? cause.getMessage()
            : "Check request fields and task types");
  }
}
