begin;
do $$
declare cid uuid:=gen_random_uuid(); denied boolean; col text;
begin
 perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
 set local role authenticated;
 insert into courses(slug,title,instructor_id) values('grant-check','Grant check','00000000-0000-0000-0000-0000000000b1') returning id into cid;
 update courses set price_egp=250,title='Edited' where id=cid;
 foreach col in array array['instructor_share_percent','rating_avg','rating_count','students_count','status','published_at'] loop
  denied:=false;
  begin
   execute format('update courses set %I = %s where id = %L',col,
    case when col='status' then quote_literal('published') when col='published_at' then 'now()' else '1' end,cid);
  exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'tutor updated protected column %',col; end if;
  denied:=false;
  begin
   execute format('insert into courses(slug,title,instructor_id,%I) values (%L,%L,%L,%s)',col,
    'grant-bad-'||col,'Bad','00000000-0000-0000-0000-0000000000b1',
    case when col='status' then quote_literal('published') when col='published_at' then 'now()' else '1' end);
  exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'tutor inserted protected column %',col; end if;
 end loop;
 reset role;
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 set local role service_role;
 update courses set status='published',published_at=now(),instructor_share_percent=60 where id=cid;
 if (select instructor_share_percent from courses where id=cid)<>60 then raise exception 'admin service update failed'; end if;
 reset role;
end $$;
rollback;
