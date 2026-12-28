package io.taskflow;

import io.taskflow.domain.Workflow;
import jakarta.persistence.*;
import java.util.Optional;
import org.hibernate.annotations.*;
import org.hibernate.type.SqlTypes;
import org.springframework.data.jpa.repository.JpaRepository;

@Entity(name = "definitions")
@Immutable
class Definition {
  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  Long id;

  long workflow;
  int version;

  @JdbcTypeCode(SqlTypes.JSON)
  Workflow spec;
}

interface Definitions extends JpaRepository<Definition, Long> {
  Optional<Definition> findFirstByWorkflowOrderByVersionDesc(long workflow);

  Optional<Definition> findByWorkflowAndVersion(long workflow, int version);
}
