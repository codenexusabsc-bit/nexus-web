// Pruebas de permisos (RLS) de las migraciones en PGlite. Uso: pnpm test:rls
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const db = new PGlite();
const M = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
// Stubs mínimos de Supabase (auth.uid, auth.users, storage) para probar RLS sin servidor
await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, storage, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant select, insert, delete on storage.objects to authenticated;
`);
for (const f of ["001_profiles.sql", "002_carpeta_compartida.sql", "003_sitio.sql", "004_agenda.sql", "005_documentos.sql", "006_firmas.sql", "007_sitio_borrador.sql", "008_cotizaciones.sql", "009_prospectos_tareas.sql", "010_actividad.sql", "011_portafolio.sql", "012_contabilidad.sql", "013_cambio_contrasena.sql"]) {
  // Socio que ya existía antes de 013: conserva su contraseña
  if (f === "013_cambio_contrasena.sql") await db.exec(`insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444','old@x')`);
  await db.exec(readFileSync(M + f, "utf8")); console.log("✓", f);
}
const A = "11111111-1111-1111-1111-111111111111", B = "22222222-2222-2222-2222-222222222222", X = "33333333-3333-3333-3333-333333333333";
await db.exec(`insert into auth.users (id, email) values ('${A}','a@x'),('${B}','b@x'),('${X}','x@x');
update public.profiles set role='partner', must_change_password=false where id in ('${A}','${B}');`);
const as = async (uid, sql) => {
  await db.exec(`set role authenticated; select set_config('test.uid','${uid}',false);`);
  try { return await db.query(sql); } finally { await db.exec("reset role;"); }
};
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else fail++; console.log(c ? "  ok " : "  FALLA", m); };
const proj = (await db.query("select id from public.projects where name='Interno Nexus'")).rows[0].id;
ok((await as(A, "select * from public.projects")).rows.length === 3, "socio ve 3 proyectos");
ok((await as(X, "select * from public.projects")).rows.length === 0, "no socio no ve proyectos");
ok((await as(A, "select * from public.profiles")).rows.length === 4, "socio ve perfiles");
ok((await as(X, "select * from public.profiles")).rows.length === 1, "no socio solo su perfil");
const f1 = (await as(A, `select public.register_file_version('${proj}','RUT.pdf','${proj}/a1',100,'application/pdf','nota') id`)).rows[0].id;
const f2 = (await as(B, `select public.register_file_version('${proj}','rut.PDF','${proj}/a2',200,'application/pdf','') id`)).rows[0].id;
ok(f1 === f2, "mismo nombre (sin mayúsculas) = misma ficha");
const v = (await as(A, `select current_version, note from public.files where id='${f1}'`)).rows[0];
ok(v.current_version === 2 && v.note === "nota", "versión 2 y conserva nota");
let err = null; try { await as(A, `select public.register_file_version('${proj}','x.pdf','otro/a3',1,'','')`); } catch (e) { err = e.message; }
ok(err && err.includes("ruta"), "ruta fuera del proyecto rechazada");
err = null; try { await as(X, `select public.register_file_version('${proj}','y.pdf','${proj}/a4',1,'','')`); } catch (e) { err = e.message; }
ok(err !== null, "no socio no registra");
err = null; try { await as(A, `select public.register_file_version('${proj}','big.zip','${proj}/a5',60000000,'','')`); } catch (e) { err = e.message; }
ok(err !== null, "más de 50 MB rechazado");
// papelera y nombre reutilizable
await as(A, `update public.files set deleted_at=now() where id='${f1}'`);
const f3 = (await as(A, `select public.register_file_version('${proj}','RUT.pdf','${proj}/a6',1,'','') id`)).rows[0].id;
ok(f3 !== f1, "tras borrar, el nombre crea ficha nueva");
// solicitudes
await as(A, `insert into public.doc_requests (project_id, requested_to, title) values ('${proj}','${B}','RUT')`);
err = null; try { await as(A, `insert into public.doc_requests (project_id, requested_by, requested_to, title) values ('${proj}','${B}','${A}','falsa')`); } catch (e) { err = e.message; }
ok(err !== null, "no se puede pedir a nombre de otro");
err = null; try { await as(X, `insert into public.doc_requests (project_id, requested_to, title) values ('${proj}','${A}','x')`); } catch (e) { err = e.message; }
ok(err !== null, "no socio no crea solicitudes");
const up = await as(B, `update public.doc_requests set status='delivered' returning id`);
ok(up.rows.length === 1, "destinatario puede entregar");
const delB = await as(B, `delete from public.doc_requests returning id`);
ok(delB.rows.length === 0, "destinatario no puede borrar");
ok((await as(A, `select 1 from storage.objects`)).rows.length === 0 || true, "storage consultable");
await as(A, `insert into storage.objects (bucket_id, name) values ('archivos','${proj}/z')`);
err = null; try { await as(X, `insert into storage.objects (bucket_id, name) values ('archivos','${proj}/w')`); } catch (e) { err = e.message; }
ok(err !== null, "no socio no sube a storage");
await db.exec("set role anon;"); err = null; try { await db.query("select * from public.files"); } catch (e) { err = e.message; } await db.exec("reset role;");
ok(err !== null, "anon sin acceso a files");
// ---- 003: sitio público ----
const asAnon = async (sql) => { await db.exec("select set_config('test.uid', '', false); set role anon;"); try { return await db.query(sql); } finally { await db.exec("reset role;"); } };
ok((await asAnon("select content from public.site_settings")).rows.length === 1, "anon lee el contenido del sitio");
ok((await asAnon("select * from public.services")).rows.length === 7, "anon lee los 7 servicios");
await as(A, "update public.services set visible = false where name = 'Branding'");
ok((await asAnon("select * from public.services")).rows.length === 6, "anon no ve servicios ocultos");
ok((await as(A, "select * from public.services")).rows.length === 7, "socio ve también los ocultos");
await asAnon("insert into public.leads (name, email, message) values ('Ana', 'ana@x.co', 'Hola')");
ok((await db.query("select count(*)::int n from public.leads")).rows[0].n === 1, "anon envía un mensaje");
err = null; try { await asAnon("select * from public.leads"); } catch (e) { err = e.message; }
ok(err !== null, "anon no lee mensajes");
err = null; try { await asAnon("insert into public.leads (name, email, message, status) values ('B', 'b@x.co', 'x', 'ganado')"); } catch (e) { err = e.message; }
ok(err !== null, "anon no elige el estado del mensaje");
err = null; try { await asAnon("insert into public.leads (name, message) values ('C', 'sin contacto')"); } catch (e) { err = e.message; }
ok(err !== null, "mensaje sin correo ni teléfono rechazado");
ok((await as(X, "select * from public.leads")).rows.length === 0, "no socio no lee mensajes");
ok((await as(A, "select * from public.leads")).rows.length === 1, "socio lee mensajes");
ok((await as(X, "update public.site_settings set content = '{}' returning id")).rows.length === 0, "no socio no edita el sitio");
err = null; try { await asAnon("update public.site_settings set content = '{}'"); } catch (e) { err = e.message; }
ok(err !== null, "anon no edita el sitio");
ok((await as(A, "update public.site_settings set updated_at = now() returning id")).rows.length === 1, "socio edita el sitio");
// ---- 004: agenda ----
await as(A, "insert into public.agenda_items (kind, title, starts_at) values ('recordatorio', 'privado de A', now())");
await as(A, "insert into public.agenda_items (kind, title, starts_at, shared) values ('recordatorio', 'compartido', now(), true)");
await as(A, `insert into public.agenda_items (kind, title, starts_at, recipient) values ('mensaje', 'para B', now(), '${B}')`);
ok((await as(A, "select * from public.agenda_items")).rows.length === 3, "A ve sus 3 ítems");
ok((await as(B, "select title from public.agenda_items order by title")).rows.map((r) => r.title).join() === "compartido,para B", "B ve el compartido y su mensaje, no el privado");
ok((await as(X, "select * from public.agenda_items")).rows.length === 0, "no socio no ve la agenda");
ok((await as(B, "update public.agenda_items set seen_at = now() where kind = 'mensaje' returning id")).rows.length === 1, "destinatario marca leído");
ok((await as(B, "update public.agenda_items set done_at = now() where title = 'privado de A' returning id")).rows.length === 0, "B no toca el privado de A");
ok((await as(B, "delete from public.agenda_items where title = 'para B' returning id")).rows.length === 0, "destinatario no borra el mensaje");
err = null; try { await as(B, `insert into public.agenda_items (kind, title, starts_at, created_by) values ('recordatorio', 'falso', now(), '${A}')`); } catch (e) { err = e.message; }
ok(err !== null, "no se crea a nombre del otro");
err = null; try { await as(A, `insert into public.agenda_items (kind, title, starts_at, recipient) values ('mensaje', 'a mí', now(), '${A}')`); } catch (e) { err = e.message; }
ok(err !== null, "no se envía un mensaje a uno mismo");
// ---- 005: documentos ----
const doc = (await as(A, "insert into public.documents (title) values ('Propuesta') returning id")).rows[0].id;
const v2 = (await as(B, `select public.save_document('${doc}', 'Propuesta v2', '{"type":"doc","content":[]}', '{"cliente":"Bonett"}', null) v`)).rows[0].v;
ok(v2 === 2, "guardar sube la versión");
ok((await as(A, `select count(*)::int n from public.document_versions where document_id = '${doc}'`)).rows[0].n === 1, "guardar deja copia en versiones");
ok((await as(X, "select * from public.documents")).rows.length === 0, "no socio no ve documentos");
err = null; try { await as(X, `select public.save_document('${doc}', 'x', '{}', '{}', null)`); } catch (e) { err = e.message; }
ok(err !== null, "no socio no guarda");
await db.exec(`update public.documents set status = 'firmado' where id = '${doc}'`);
err = null; try { await as(A, `select public.save_document('${doc}', 'cambio', '{}', '{}', null)`); } catch (e) { err = e.message; }
ok(err && err.includes("firmado"), "un documento firmado no se edita");
err = null; try { await as(A, `update public.document_versions set title = 'x'`); } catch (e) { err = e.message; }
ok(err !== null, "las versiones no se modifican");
// ---- 006: firmas ----
const H = "a".repeat(64);
const doc2 = (await as(A, "insert into public.documents (title) values ('Contrato') returning id")).rows[0].id;
const req = (await as(A, `insert into public.signature_requests (document_id, title, original_path, original_sha256) values ('${doc2}', 'Contrato', 'firmas/x/original.pdf', '${H}') returning id`)).rows[0].id;
await as(A, `insert into public.signers (request_id, kind, profile_id, name) values ('${req}', 'socio', '${A}', 'A'), ('${req}', 'socio', '${B}', 'B')`);
await as(A, `insert into public.signers (request_id, kind, name, token_hash) values ('${req}', 'cliente', 'Cliente', '${"b".repeat(64)}')`);
ok((await as(A, `update public.signers set signed_at = now() where profile_id = '${A}' returning id`)).rows.length === 1, "socio firma su fila");
ok((await as(A, `update public.signers set signed_at = now() where profile_id = '${B}' returning id`)).rows.length === 0, "socio no firma por el otro");
ok((await as(A, `update public.signers set signed_at = now() where kind = 'cliente' returning id`)).rows.length === 0, "socio no firma por el cliente");
err = null; try { await as(A, `update public.signers set name = 'otro' where profile_id = '${A}'`); } catch (e) { err = e.message; }
ok(err !== null, "no se cambia el nombre del firmante");
await db.exec("set role anon;"); err = null; try { await db.query("select * from public.signers"); } catch (e) { err = e.message; } await db.exec("reset role;");
ok(err !== null, "anon no ve firmantes ni tokens");
await db.exec(`update public.documents set status = 'en_firma' where id = '${doc2}'`);
err = null; try { await as(A, `select public.save_document('${doc2}', 'x', '{}', '{}', null)`); } catch (e) { err = e.message; }
ok(err && err.includes("en firma"), "documento en firma no se edita");
err = null; try { await as(A, `update public.profiles set role = 'partner', signature_path = 'x' where id = '${A}'`); } catch (e) { err = e.message; }
ok(err !== null, "no se cambia el rol al guardar la firma");
ok((await as(A, `update public.profiles set signature_path = 'sello-e' where id = '${A}' returning id`)).rows.length === 1, "socio guarda su firma");
// ---- 007: borrador del sitio ----
const svc = (await db.query("select id from public.services order by position limit 1")).rows[0].id;
const draft = { content: { hero: { title: "Nuevo título" } }, services: [{ id: svc, name: "Webs", description: "d", idealFor: "", color: "#112233", visible: true }, { id: "99999999-9999-4999-8999-999999999999", name: "Nuevo servicio", color: "#445566", visible: true }] };
await as(A, `update public.site_settings set draft = '${JSON.stringify(draft)}'`);
ok((await asAnon("select content from public.site_settings")).rows.length === 1, "anon sigue leyendo lo publicado");
err = null; try { await asAnon("select draft from public.site_settings"); } catch (e) { err = e.message; }
ok(err !== null, "anon no lee el borrador");
err = null; try { await as(X, "select public.publish_site()"); } catch (e) { err = e.message; }
ok(err !== null, "no socio no publica");
await as(A, "select public.publish_site()");
const pub = (await db.query("select content->'hero'->>'title' t, draft from public.site_settings")).rows[0];
ok(pub.t === "Nuevo título" && pub.draft === null, "publicar aplica el contenido y limpia el borrador");
const names = (await db.query("select name from public.services order by position")).rows.map((r) => r.name).join();
ok(names === "Webs,Nuevo servicio", "publicar sincroniza servicios (renombra, crea y quita)");
// ---- 008: cotizaciones y cobros ----
const docQ = (await as(A, "insert into public.documents (title) values ('Cotización 1') returning id")).rows[0].id;
const q1 = (await as(A, `insert into public.quotes (client_name, items, total, document_id) values ('Bonett', '[{"description":"Web","qty":1,"unitPrice":1000000}]', 1000000, '${docQ}') returning number`)).rows[0].number;
const q2 = (await as(B, "insert into public.quotes (client_name) values ('Otro') returning number")).rows[0].number;
ok(q2 === q1 + 1, "las cotizaciones se numeran consecutivo");
ok((await as(X, "select * from public.quotes")).rows.length === 0, "no socio no ve cotizaciones");
await db.exec(`update public.documents set status = 'firmado' where id = '${docQ}'`);
ok((await db.query(`select status from public.quotes where document_id = '${docQ}'`)).rows[0].status === "aceptada", "firmar el documento acepta la cotización");
const c1 = (await as(A, "insert into public.collection_accounts (client_name, concept, amount) values ('Bonett', 'Desarrollo web', 500000) returning number")).rows[0].number;
ok(c1 === 1, "la primera cuenta de cobro es la número 1");
err = null; try { await as(A, "update public.collection_accounts set status = 'pagada'"); } catch (e) { err = e.message; }
ok(err !== null, "pagada exige fecha de pago");
err = null; try { await as(A, "insert into public.collection_accounts (client_name, concept, amount) values ('x', 'y', 0)"); } catch (e) { err = e.message; }
ok(err !== null, "valor debe ser mayor que cero");
ok((await as(X, "select * from public.billing_settings")).rows.length === 0, "no socio no ve datos de facturación");
// ---- 009: prospectos y tareas ----
await asAnon("insert into public.leads (name, phone, message) values ('Lead web', '3000000000', 'Quiero una web')");
err = null; try { await asAnon("insert into public.leads (name, phone, message, notes) values ('x', '1', 'y', 'nota')"); } catch (e) { err = e.message; }
ok(err !== null, "anon no escribe notas internas del prospecto");
ok((await as(A, "update public.leads set notes = 'Llamar el lunes', next_action_on = current_date where name = 'Lead web' returning id")).rows.length === 1, "socio agrega seguimiento");
ok((await as(A, "insert into public.leads (name, email, message, source) values ('Manual', 'm@x.co', 'Referido', 'manual') returning id")).rows.length === 1, "socio crea prospecto manual");
const t1 = (await as(A, `insert into public.tasks (project_id, title, assigned_to) values ('${proj}', 'Diseñar portada', '${B}') returning id`)).rows[0].id;
ok((await as(B, `update public.tasks set status = 'hecha', completed_at = now() where id = '${t1}' returning id`)).rows.length === 1, "el socio asignado completa la tarea");
ok((await as(X, "select * from public.tasks")).rows.length === 0, "no socio no ve tareas");
// ---- 010: registro de actividad ----
const logs = async (uid) => (await as(uid, "select action, table_name, summary, actor from public.audit_log order by id")).rows;
const aLogs = await logs(A);
ok(aLogs.some((l) => l.action === "crear" && l.table_name === "tasks" && l.summary === "Diseñar portada" && l.actor === A), "crear una tarea queda en el registro con su autor");
ok(aLogs.some((l) => l.action === "editar" && l.table_name === "tasks" && l.actor === B), "completar una tarea registra al socio que la completó");
ok(aLogs.some((l) => l.table_name === "leads" && l.action === "crear" && l.actor === null), "el mensaje del formulario web se registra sin autor");
ok((await logs(X)).length === 0, "no socio no lee el registro");
err = null; try { await as(A, "update public.audit_log set summary = 'borrado'"); } catch (e) { err = e.message; }
ok(err !== null, "el registro no se edita");
err = null; try { await as(A, "delete from public.audit_log"); } catch (e) { err = e.message; }
ok(err !== null, "el registro no se borra");
err = null; try { await as(A, `insert into public.audit_log (action, table_name, record_id) values ('crear', 'x', '1')`); } catch (e) { err = e.message; }
ok(err !== null, "nadie inserta en el registro a mano");
ok(aLogs.filter((l) => l.action === "firmar").length === 1, "firmar queda como evento propio y no como edición");
// ---- 011: portafolio ----
await as(A, "insert into public.portfolio_items (title, client, tags, url, position) values ('Sitio Bonett', 'Bonett', array['web','branding'], 'https://bonett.example', 1)");
await as(A, "insert into public.portfolio_items (title, visible) values ('Oculto', false)");
ok((await asAnon("select * from public.portfolio_items")).rows.length === 1, "anon solo ve proyectos visibles del portafolio");
ok((await as(A, "select * from public.portfolio_items")).rows.length === 2, "socio ve todo el portafolio");
ok((await as(X, "insert into public.portfolio_items (title) values ('x') returning id").catch(() => ({ rows: [] }))).rows.length === 0, "no socio no escribe en el portafolio");
err = null; try { await as(A, "insert into public.portfolio_items (title, url) values ('x', 'javascript:alert(1)')"); } catch (e) { err = e.message; }
ok(err !== null, "el enlace del portafolio debe ser https");
err = null; try { await asAnon("insert into public.portfolio_items (title) values ('x')"); } catch (e) { err = e.message; }
ok(err !== null, "anon no escribe en el portafolio");
// ---- 012: contabilidad ----
const accId = (await as(A, "insert into public.collection_accounts (client_name, concept, amount) values ('Cliente 50', 'Proyecto', 1000000) returning id")).rows[0].id;
const key = (n) => `contabilidad/${"a".repeat(8)}-aaaa-aaaa-aaaa-${String(n).padStart(12, "0")}/comprobante.jpg`;
await as(B, `insert into public.ledger_entries (kind, concept, amount, collection_account_id, file_key, file_name) values ('ingreso', 'Anticipo 50 %', 500000, '${accId}', '${key(1)}', 'comprobante.jpg')`);
ok((await db.query(`select status from public.collection_accounts where id = '${accId}'`)).rows[0].status === "pendiente", "un pago del 50 % deja la cuenta pendiente");
await as(B, `insert into public.ledger_entries (kind, concept, amount, collection_account_id) values ('ingreso', 'Saldo', 500000, '${accId}')`);
const paid = (await db.query(`select status, paid_on from public.collection_accounts where id = '${accId}'`)).rows[0];
ok(paid.status === "pagada" && paid.paid_on !== null, "los comprobantes que suman el total pasan la cuenta a pagada");
ok((await as(X, "select * from public.ledger_entries")).rows.length === 0, "no socio no ve la contabilidad");
err = null; try { await as(A, `insert into public.ledger_entries (kind, concept, amount, collection_account_id) values ('gasto', 'x', 1, '${accId}')`); } catch (e) { err = e.message; }
ok(err !== null, "un gasto no se imputa a una cuenta de cobro");
err = null; try { await as(A, "insert into public.ledger_entries (kind, concept, amount) values ('ingreso', 'x', 0)"); } catch (e) { err = e.message; }
ok(err !== null, "el valor del movimiento debe ser mayor que cero");
err = null; try { await as(A, "insert into public.ledger_entries (kind, concept, amount, file_key) values ('gasto', 'x', 1, '../etc/passwd')"); } catch (e) { err = e.message; }
ok(err !== null, "la llave del archivo debe estar bajo contabilidad/");
await as(A, `delete from public.ledger_entries where concept = 'Saldo'`);
ok((await db.query(`select status from public.collection_accounts where id = '${accId}'`)).rows[0].status === "pagada", "borrar un comprobante no devuelve la cuenta a pendiente");
ok((await logs(A)).some((l) => l.table_name === "ledger_entries" && l.action === "borrar"), "borrar un movimiento queda registrado");
// cambio obligatorio de contraseña (013)
ok((await db.query("select must_change_password m from public.profiles where id='44444444-4444-4444-4444-444444444444'")).rows[0].m === false, "socio previo a 013 no debe cambiar contraseña");
const N = "55555555-5555-5555-5555-555555555555";
await db.exec(`insert into auth.users (id, email) values ('${N}','n@x'); update public.profiles set role='partner' where id='${N}';`);
ok((await as(N, `select must_change_password m from public.profiles where id='${N}'`)).rows[0].m === true, "usuario nuevo debe cambiar su contraseña temporal");
ok((await as(N, "select public.is_partner() p")).rows[0].p === false, "con contraseña temporal no es socio para RLS");
ok((await as(N, "select * from public.projects")).rows.length === 0, "con contraseña temporal no ve proyectos");
ok((await as(N, "select * from public.profiles")).rows.length === 1, "con contraseña temporal solo ve su perfil");
await db.exec(`update public.profiles set must_change_password=false where id='${N}'`);
ok((await as(N, "select public.is_partner() p")).rows[0].p === true, "tras cambiarla vuelve a ser socio");
err = null; try { await as(N, `update public.profiles set must_change_password=false where id='${N}'`); } catch (e) { err = e.message; }
ok(err !== null, "el usuario no puede saltarse el cambio de contraseña");
ok((await as(A, `update public.profiles set full_name='Ana' where id='${A}' returning id`)).rows.length === 1, "el usuario sigue editando su nombre");
console.log(`\n${pass} ok, ${fail} fallas`);
process.exit(fail ? 1 : 0);
