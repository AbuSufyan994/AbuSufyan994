create table profiles(id uuid primary key references auth.users on delete cascade, username text unique not null, name text not null, last_seen timestamptz default now());
create table contacts(owner uuid references profiles on delete cascade default auth.uid(), contact uuid references profiles on delete cascade, primary key(owner,contact));
create table messages(id uuid primary key, sender uuid not null default auth.uid() references profiles, receiver uuid not null references profiles, kind text not null, body text, file_path text, file_name text, reply_to uuid, reactions jsonb not null default '{}', deleted boolean not null default false, created_at timestamptz not null default now(), delivered_at timestamptz, read_at timestamptz);
create table statuses(id uuid primary key default gen_random_uuid(), owner uuid not null default auth.uid() references profiles, body text, file_path text, created_at timestamptz default now());
create table calls(id uuid primary key, caller uuid not null default auth.uid() references profiles, callee uuid not null references profiles, video boolean, answered boolean default false, created_at timestamptz default now());
create table signals(id bigint generated always as identity primary key, from_id uuid not null default auth.uid(), to_id uuid not null, data jsonb not null);

create function new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into profiles(id,username,name) values(new.id, lower(new.raw_user_meta_data->>'username'), new.raw_user_meta_data->>'name'); return new; end $$;
create trigger on_signup after insert on auth.users for each row execute function new_user();

create function can_see(p uuid) returns boolean language sql security definer set search_path=public as $$
select p=auth.uid() or exists(select 1 from contacts where (owner=auth.uid() and contact=p) or (owner=p and contact=auth.uid()))
 or exists(select 1 from messages where (sender=p and receiver=auth.uid()) or (sender=auth.uid() and receiver=p))
 or exists(select 1 from calls where caller=p and callee=auth.uid()) $$;
create function saved_me(p uuid) returns boolean language sql security definer set search_path=public as $$
select exists(select 1 from contacts where owner=p and contact=auth.uid()) $$;
create function add_contact(p_username text) returns uuid language plpgsql security definer set search_path=public as $$
declare f uuid; begin
select id into f from profiles where username=lower(trim(p_username)) and id<>auth.uid();
if f is null then raise exception 'Is username ka koi user nahi'; end if;
insert into contacts(owner,contact) values(auth.uid(),f) on conflict do nothing; return f; end $$;

alter table profiles enable row level security;
alter table contacts enable row level security;
alter table messages enable row level security;
alter table statuses enable row level security;
alter table calls enable row level security;
alter table signals enable row level security;
create policy p1 on profiles for select to authenticated using (can_see(id));
create policy p2 on profiles for update to authenticated using (id=auth.uid());
create policy c1 on contacts for select to authenticated using (owner=auth.uid());
create policy m1 on messages for select to authenticated using (auth.uid() in (sender,receiver));
create policy m2 on messages for insert to authenticated with check (sender=auth.uid() and (file_path is null or file_path like auth.uid()||'/%'));
create policy s1 on statuses for select to authenticated using (owner=auth.uid() or (created_at>now()-interval '24 hours' and saved_me(owner)));
create policy s2 on statuses for insert to authenticated with check (owner=auth.uid() and (file_path is null or file_path like auth.uid()||'/%'));
create policy k1 on calls for select to authenticated using (auth.uid() in (caller,callee));
create policy k2 on calls for insert to authenticated with check (caller=auth.uid());
create policy k3 on calls for update to authenticated using (callee=auth.uid());
create policy g1 on signals for select to authenticated using (to_id=auth.uid());
create policy g2 on signals for insert to authenticated with check (from_id=auth.uid());

create function mark_messages(p_peer uuid, p_read boolean) returns void language sql security definer set search_path=public as $$
update messages set delivered_at=coalesce(delivered_at,now()), read_at=case when p_read then coalesce(read_at,now()) else read_at end
where receiver=auth.uid() and sender=p_peer and (delivered_at is null or (p_read and read_at is null)) $$;
create function react(p_id uuid, p_emoji text) returns void language sql security definer set search_path=public as $$
update messages set reactions=reactions||jsonb_build_object(auth.uid()::text,p_emoji) where id=p_id and auth.uid() in (sender,receiver) $$;
create function delete_message(p_id uuid) returns void language sql security definer set search_path=public as $$
update messages set deleted=true, body=null, file_path=null, file_name=null where id=p_id and sender=auth.uid() $$;

insert into storage.buckets(id,name,public) values('media','media',false);
create policy f1 on storage.objects for insert to authenticated with check (bucket_id='media' and (storage.foldername(name))[1]=auth.uid()::text);
create policy f2 on storage.objects for select to authenticated using (bucket_id='media' and ((storage.foldername(name))[1]=auth.uid()::text
 or exists(select 1 from public.messages m where m.file_path=name) or exists(select 1 from public.statuses s where s.file_path=name)));
create policy f3 on storage.objects for delete to authenticated using (bucket_id='media' and (storage.foldername(name))[1]=auth.uid()::text);

alter publication supabase_realtime add table messages, signals;
