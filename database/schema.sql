-- PostgreSQL production schema (referência; STORAGE_MODE=file é o modo local de demonstração). Nota geral de 1 a 10.
create table roles (id serial primary key, name varchar(30) unique not null);
create table sectors (id serial primary key, slug varchar(60) unique not null, name varchar(100) not null);
create table teams (id serial primary key, name varchar(100) not null);
create table users (id serial primary key, name varchar(120) not null, email varchar(160) unique not null, password_hash text not null, role_id int references roles(id));
create table user_sectors (user_id int references users(id) on delete cascade, sector_id int references sectors(id) on delete cascade, primary key(user_id,sector_id));
create table survey_questions (id bigserial primary key, sector_id int references sectors(id) on delete cascade, scope varchar(12) not null check(scope in ('global','sector')), title text not null, help_text text, response_type varchar(20) not null, options jsonb not null default '[]', labels jsonb not null default '[]', required boolean not null default false, display_order int not null, active boolean not null default true, critical_limit smallint, version int not null default 1, stage varchar(40));
create unique index one_global_question on survey_questions(scope) where scope='global';
create table schedules (id serial primary key, sector_id int references sectors(id), team_id int references teams(id), work_date date not null, shift varchar(12) not null, unique(sector_id,work_date,shift));
create table survey_responses (id bigserial primary key, sector_id int references sectors(id), schedule_id int references schedules(id), rating smallint check(rating between 1 and 10), anonymous boolean not null default true, phone varchar(20), created_at timestamptz not null default now());
create table answer_details (id bigserial primary key, response_id bigint references survey_responses(id) on delete cascade, question_id bigint references survey_questions(id), value jsonb, question_snapshot jsonb not null);
create table manifestations (id bigserial primary key,response_id bigint unique references survey_responses(id) on delete cascade,type varchar(20),message text,status varchar(30) default 'nova');
create table audit_logs (id bigserial primary key,user_id int references users(id),action varchar(100),created_at timestamptz default now());
create index idx_response_sector_date on survey_responses(sector_id,created_at); create index idx_schedule_context on schedules(sector_id,work_date,shift);
