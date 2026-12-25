create table users (
  id bigint generated always as identity primary key,
  email text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table sessions (
  -- Only a hash is stored, so a leaked database does not contain usable session tokens.
  token_hash bytea primary key,
  user_id bigint not null references users on delete cascade,
  expires_at timestamptz not null
);
create index sessions_user on sessions (user_id);

create table projects (
  id bigint generated always as identity primary key,
  owner_id bigint not null references users on delete cascade,
  name text not null,
  -- Identifies the project in the script tag. Anyone can read it there, so it only allows sending reports.
  public_key text not null unique,
  -- Empty means any website may send reports.
  allowed_origins text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index projects_owner on projects (owner_id);

-- One row per distinct bug. Reports with the same fingerprint belong together.
create table issues (
  id bigint generated always as identity primary key,
  project_id bigint not null references projects on delete cascade,
  fingerprint text not null,
  title text not null,
  culprit text not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  -- Counts every report ever received, including those whose recording has been deleted since.
  report_count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  reopened_at timestamptz,
  unique (project_id, fingerprint)
);
-- Matches the issue list exactly: filter by project and status, newest first.
create index issues_list on issues (project_id, status, last_seen desc, id desc);

create table reports (
  -- Made by the browser, so a report that is sent twice is only counted once.
  id text primary key,
  issue_id bigint not null references issues on delete cascade,
  message text not null,
  stack text,
  url text not null,
  user_agent text not null,
  started_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  duration_ms integer not null,
  recording bytea not null
);
create index reports_by_issue on reports (issue_id, received_at desc, id desc);
-- Recordings are gzipped already. Stop PostgreSQL from trying to compress them again.
alter table reports alter column recording set storage external;
