begin;
create or replace function public.valid_submission_video_url(value text, deploy boolean)
returns boolean language sql immutable security invoker set search_path='' as $function$
 select value is not null and length(value)<=2048 and value !~ '[[:space:]\\]' and (
 (value='' and not deploy) or
 value ~ '^https://(www\.|m\.)?youtube\.com/watch\?v=[A-Za-z0-9_-]{11}(&[^#]*)?(#.*)?$' or
 value ~ '^https://(www\.|m\.)?youtube\.com/(embed|shorts|live)/[A-Za-z0-9_-]{11}/?(\?[^#]*)?(#.*)?$' or
 value ~ '^https://(www\.)?youtube-nocookie\.com/embed/[A-Za-z0-9_-]{11}/?(\?[^#]*)?(#.*)?$' or
 value ~ '^https://youtu\.be/[A-Za-z0-9_-]{11}/?(\?[^#]*)?(#.*)?$' or
 value ~ '^https://drive\.google\.com/file/d/[A-Za-z0-9_-]{10,200}/(view|preview)/?(\?[^#]*)?(#.*)?$' or
 value ~ '^https://drive\.google\.com/(open|uc)\?id=[A-Za-z0-9_-]{10,200}(&[^#]*)?(#.*)?$'
 );
$function$;
revoke all on function public.valid_submission_video_url(text,boolean) from public,anon;
grant execute on function public.valid_submission_video_url(text,boolean) to authenticated;
-- Patch only validation functions; do not rewrite existing project documents.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure) into definition;

 definition := replace(definition, 'or d - array[''version'',''id'',''title'',''category'',''summary'',', 'or d - array[''highlight'',''version'',''id'',''title'',''category'',''summary'',');
 definition := replace(definition, ' if length(d->>''title'')', E' if d ? ''highlight'' and (jsonb_typeof(d->''highlight'') is distinct from ''string'' or length(d->>''highlight'') > 120 or d->>''highlight'' ~ E''[\\r\\n]'' or (deploy and btrim(d->>''highlight'')='''')) then raise exception ''Invalid highlight'' using errcode=''23514''; end if;\n if length(d->>''title'')');
 definition := replace(definition, ' elsif x->>''type'' in (''image'',''file'') then', E' elsif x->>''type''=''video'' then\n if not x ?& array[''type'',''url''] or x - array[''id'',''type'',''url''] <> ''{}'' or jsonb_typeof(x->''url'') is distinct from ''string'' or length(x->>''url'') > 2048 or not public.valid_submission_video_url(x->>''url'',deploy) then raise exception ''Invalid video block'' using errcode=''23514''; end if;\n elsif x->>''type'' in (''image'',''file'') then');
 execute definition;
 select pg_get_functiondef('public.save_project_submission(uuid,jsonb,boolean)'::regprocedure) into definition;
 definition := replace(definition, ' perform public.validate_submission(p_project_id,p_document,p_deploy);', E' if p_deploy and (jsonb_typeof(p_document->''highlight'') is distinct from ''string'' or btrim(p_document->>''highlight'')='''') then raise exception ''Deploy requires highlight'' using errcode=''23514''; end if;\n perform public.validate_submission(p_project_id,p_document,p_deploy);');
 execute definition;
end $migration$;
commit;
