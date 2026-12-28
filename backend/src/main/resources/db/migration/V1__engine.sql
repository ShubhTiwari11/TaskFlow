create table workflows (
 id bigserial primary key, archived boolean not null default false,
 revision bigint not null default 0, created timestamptz not null default now()
);
create table definitions (
 id bigserial primary key, workflow bigint not null references workflows,
 version int not null, spec jsonb not null, created timestamptz not null default now(),
 unique(workflow,version)
);
create table runs (
 id bigserial primary key, definition bigint not null references definitions,
 status text not null default 'RUNNING', input jsonb not null,
 consumer text not null, token varchar(128), request_hash text not null,
 started timestamptz not null default now(), finished timestamptz,
 unique(consumer,token)
);
create index runs_definition on runs(definition,id desc);
create index runs_status on runs(status,id desc);
create table tasks (
 id bigserial primary key, run bigint not null references runs, key text not null,
 config jsonb not null, status text not null, attempt int not null default 0,
 due timestamptz not null default now(), worker text, lease timestamptz,
 started timestamptz, finished timestamptz, output jsonb, error text,
 unique(run,key)
);
create index ready on tasks(due,id) where status='READY';
create index expired on tasks(lease) where status='RUNNING';
create index parents on tasks using gin ((config->'dependsOn'));
create table attempts (
 task bigint references tasks, number int, worker text not null,
 status text not null default 'RUNNING', started timestamptz not null default clock_timestamp(),
 finished timestamptz, error text, primary key(task,number)
);
create table workers(id text primary key, heartbeat timestamptz not null, capacity int not null);
create table destinations(name text primary key, endpoint text not null);
create table credentials(id bigserial primary key, name text not null, digest text unique not null, created timestamptz default now());
create view history as
 select r.id,d.workflow,d.version,d.spec->>'name' as name,r.status,r.started,r.finished,
 (select count(*) from tasks where run=r.id and status='SUCCEEDED') as completed,
 jsonb_array_length(d.spec->'tasks') as total,
 (select sum(greatest(attempt-1,0)) from tasks where run=r.id) as retries
 from runs r join definitions d on r.definition=d.id;
