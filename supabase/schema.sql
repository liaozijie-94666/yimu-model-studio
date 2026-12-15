-- 衣模 YIMU — Supabase 存档与登录表结构
-- 在 Supabase 控制台：SQL Editor → New query → 粘贴本文件 → Run。
-- 前置条件：项目已启用 Email 认证（Authentication → Providers → Email）。

-- ========== 1. 生成记录表 ==========
create table if not exists public.generations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  provider    text,
  model       jsonb not null default '{}'::jsonb,
  scene       text,
  ratio       text,
  count       integer,
  prompt      text,
  garments    jsonb not null default '[]'::jsonb,
  outputs     jsonb not null default '[]'::jsonb,
  note        text
);

create index if not exists generations_user_created_idx
  on public.generations (user_id, created_at desc);

-- 行级安全：只能读写自己的记录
alter table public.generations enable row level security;

drop policy if exists "generations: select own" on public.generations;
create policy "generations: select own"
  on public.generations for select
  using (auth.uid() = user_id);

drop policy if exists "generations: insert own" on public.generations;
create policy "generations: insert own"
  on public.generations for insert
  with check (auth.uid() = user_id);

drop policy if exists "generations: delete own" on public.generations;
create policy "generations: delete own"
  on public.generations for delete
  using (auth.uid() = user_id);

-- ========== 2. 图片存储桶 ==========
-- 路径约定：<user_id>/<record_id>/input|<output>/<index>-<文件名>
insert into storage.buckets (id, name, public)
values ('generations', 'generations', true)
on conflict (id) do nothing;

-- 对象归属：路径第一段是 user_id，必须与当前登录用户一致
drop policy if exists "objects: select own" on storage.objects;
create policy "objects: select own"
  on storage.objects for select
  using (
    bucket_id = 'generations'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "objects: insert own" on storage.objects;
create policy "objects: insert own"
  on storage.objects for insert
  with check (
    bucket_id = 'generations'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "objects: delete own" on storage.objects;
create policy "objects: delete own"
  on storage.objects for delete
  using (
    bucket_id = 'generations'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- 说明：桶设为 public 是为了前端直接用公网 URL 渲染图片；
-- 路径里带不可猜测的 user_id / record_id。若后续要做隐私素材，
-- 把上面 insert 的 public 改成 false，前端改用 getSignedUrl() 取临时链接。

-- ========== 3. 论坛：帖子 ==========
create table if not exists public.forum_posts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  title         text not null check (char_length(title) between 1 and 80),
  body          text not null default '',
  category      text not null,
  tags          jsonb not null default '[]'::jsonb,
  images        jsonb not null default '[]'::jsonb,
  author_name   text not null default '',
  likes_count   integer not null default 0,
  comments_count integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists forum_posts_created_idx
  on public.forum_posts (created_at desc);
create index if not exists forum_posts_category_idx
  on public.forum_posts (category);

alter table public.forum_posts enable row level security;

-- 帖子公开可读；只能写自己的
drop policy if exists "forum_posts: select all" on public.forum_posts;
create policy "forum_posts: select all"
  on public.forum_posts for select using (true);

drop policy if exists "forum_posts: insert own" on public.forum_posts;
create policy "forum_posts: insert own"
  on public.forum_posts for insert
  with check (auth.uid() = user_id);

drop policy if exists "forum_posts: update own" on public.forum_posts;
create policy "forum_posts: update own"
  on public.forum_posts for update
  using (auth.uid() = user_id);

drop policy if exists "forum_posts: delete own" on public.forum_posts;
create policy "forum_posts: delete own"
  on public.forum_posts for delete
  using (auth.uid() = user_id);

-- ========== 4. 论坛：点赞 ==========
create table if not exists public.forum_likes (
  post_id    uuid not null references public.forum_posts(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.forum_likes enable row level security;

drop policy if exists "forum_likes: select all" on public.forum_likes;
create policy "forum_likes: select all"
  on public.forum_likes for select using (true);

drop policy if exists "forum_likes: insert own" on public.forum_likes;
create policy "forum_likes: insert own"
  on public.forum_likes for insert
  with check (auth.uid() = user_id);

drop policy if exists "forum_likes: delete own" on public.forum_likes;
create policy "forum_likes: delete own"
  on public.forum_likes for delete
  using (auth.uid() = user_id);

-- ========== 5. 论坛：评论 ==========
create table if not exists public.forum_comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.forum_posts(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 500),
  author_name text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists forum_comments_post_idx
  on public.forum_comments (post_id, created_at asc);

alter table public.forum_comments enable row level security;

drop policy if exists "forum_comments: select all" on public.forum_comments;
create policy "forum_comments: select all"
  on public.forum_comments for select using (true);

drop policy if exists "forum_comments: insert own" on public.forum_comments;
create policy "forum_comments: insert own"
  on public.forum_comments for insert
  with check (auth.uid() = user_id);

drop policy if exists "forum_comments: delete own" on public.forum_comments;
create policy "forum_comments: delete own"
  on public.forum_comments for delete
  using (auth.uid() = user_id);

-- ========== 6. 计数触发器：点赞数 / 评论数自动维护 ==========
create or replace function public.forum_bump_likes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.forum_posts set likes_count = likes_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.forum_posts set likes_count = greatest(likes_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end $$;

drop trigger if exists forum_likes_bump on public.forum_likes;
create trigger forum_likes_bump
  after insert or delete on public.forum_likes
  for each row execute function public.forum_bump_likes();

create or replace function public.forum_bump_comments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.forum_posts set comments_count = comments_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.forum_posts set comments_count = greatest(comments_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end $$;

drop trigger if exists forum_comments_bump on public.forum_comments;
create trigger forum_comments_bump
  after insert or delete on public.forum_comments
  for each row execute function public.forum_bump_comments();

-- ========== 7. 论坛图片存储桶（公开可读，仅本人可写自己的目录） ==========
insert into storage.buckets (id, name, public)
values ('forum', 'forum', true)
on conflict (id) do nothing;

drop policy if exists "forum objects: select all" on storage.objects;
create policy "forum objects: select all"
  on storage.objects for select
  using (bucket_id = 'forum');

drop policy if exists "forum objects: insert own" on storage.objects;
create policy "forum objects: insert own"
  on storage.objects for insert
  with check (
    bucket_id = 'forum'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "forum objects: delete own" on storage.objects;
create policy "forum objects: delete own"
  on storage.objects for delete
  using (
    bucket_id = 'forum'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- ========== 8. 角色授权（表级权限，RLS 策略生效的前置条件） ==========
grant usage on schema public to anon, authenticated;
grant select on public.forum_posts, public.forum_likes, public.forum_comments to anon, authenticated;
grant insert, update, delete on public.forum_posts to authenticated;
grant insert, delete on public.forum_likes to authenticated;
grant insert, update, delete on public.forum_comments to authenticated;
