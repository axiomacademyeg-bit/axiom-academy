begin;
do $$ declare st uuid:='00000000-0000-0000-0000-0000000000c1'; sub uuid; other uuid; root uuid; child uuid; fid uuid; denied boolean;
begin
 select id into sub from subjects where student_id=st limit 1; select id into other from subjects where student_id=st and id<>sub limit 1;
 if sub is null then raise exception 'seed subject missing'; end if;
 perform set_config('request.jwt.claims',json_build_object('sub',st,'role','authenticated')::text,true); set local role authenticated;
 insert into material_folders(student_id,subject_id,name) values(st,sub,'Slides') returning id into root;
 insert into material_folders(student_id,subject_id,parent_id,name) values(st,sub,root,'Chapters') returning id into child;
 begin update material_folders set parent_id=child where id=root; raise exception 'cycle allowed'; exception when raise_exception then if sqlerrm='cycle allowed' then raise; end if; end;
 if other is not null then begin insert into material_folders(student_id,subject_id,parent_id,name) values(st,other,root,'Bad'); raise exception 'cross subject folder allowed'; exception when raise_exception then if sqlerrm='cross subject folder allowed' then raise; end if; end; end if;
 fid:=gen_random_uuid();
 insert into files(id,student_id,subject_id,folder_id,original_name,storage_path,mime_type,size) values(fid,st,sub,child,'x.pdf',st||'/'||sub||'/'||fid||'.pdf','application/pdf',100);
 delete from material_folders where id=child;
 if (select folder_id from files where id=fid)<>root then raise exception 'file did not move to parent'; end if;
 reset role;
end $$;
rollback;
