-- Esquema completo de la base de datos de Sistema TI.
-- Se ejecuta en CADA inicio del servidor (db.js) y es idempotente: "create ... if not exists" y "alter ... add column if not exists".
-- Regla para quien lo modifique: solo AGREGAR (tablas, columnas, índices). Nunca borrar ni cambiar tipos, así actualizar
-- una instalación existente jamás pierde datos. Todas las tablas llevan company_id: el sistema admite varias empresas.
-- No requiere superusuario de PostgreSQL.
-- Empresas (el sistema puede atender varias). Guarda también los textos del acta.
create table if not exists companies(
  id serial primary key, name text not null, ruc text, address text,
  logo text, acta_text text);
-- Áreas y departamentos, en árbol (parent_id) y con su jefe (manager_id) que firma las actas.
create table if not exists areas(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, parent_id int references areas on delete set null, manager_id int);
-- Cargos de las personas.
create table if not exists positions(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, parent_id int references positions on delete set null);
-- Centros de costo.
create table if not exists cost_centers(
  id serial primary key, company_id int not null references companies on delete cascade,
  code text not null, name text not null, unique(company_id, code));
-- Personas de la organización (quienes reciben equipos e insumos).
create table if not exists people(
  id serial primary key, company_id int not null references companies on delete cascade,
  doc text, name text not null, email text,
  area_id int references areas on delete set null,
  position_id int references positions on delete set null,
  cost_center_id int references cost_centers on delete set null,
  can_sign boolean not null default false, active boolean not null default true);
-- Usuarios que entran al sistema (clave con hash, rol, perfil de permisos y persona vinculada).
create table if not exists users(
  id serial primary key, company_id int references companies on delete cascade,
  username text not null unique, pass_hash text not null, role text not null,
  person_id int references people on delete set null, active boolean not null default true);
-- Sesiones abiertas: solo se guarda el hash del token.
create table if not exists sessions(
  token_hash text primary key, user_id int not null references users on delete cascade,
  expires timestamptz not null);
-- Tipos de equipo (Laptop, Monitor...) con su prefijo de código y el formulario de características que piden.
create table if not exists asset_types(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, prefix text not null default 'EQ', renewal_months int);
-- Ingresos de equipos: guías de proveedor, ingresos manuales y stock inicial.
create table if not exists guides(
  id serial primary key, company_id int not null references companies on delete cascade,
  number text not null, date date not null, supplier text, notes text);
-- Equipos (activos). Su código se imprime en la etiqueta y sirve para la trazabilidad.
create table if not exists assets(
  id serial primary key, company_id int not null references companies on delete cascade,
  code text not null, type_id int references asset_types, brand text, model text, serial text,
  status text not null default 'disponible',
  person_id int references people, cost_center_id int references cost_centers on delete set null,
  guide_id int references guides on delete set null, location text,
  purchase_date date, warranty_until date, renewal_date date,
  specs text, unique(company_id, code));
-- Trazabilidad: cada movimiento de un equipo (alta, asignación, devolución, baja...). Solo se agregan filas.
create table if not exists asset_events(
  id serial primary key, company_id int not null references companies on delete cascade,
  asset_id int not null references assets on delete cascade, at timestamptz not null default now(),
  kind text not null, detail text, person_id int references people on delete set null,
  username text);
-- Insumos y periféricos con su stock.
create table if not exists consumables(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, category text not null default 'consumible',
  stock int not null default 0 check (stock >= 0), min_stock int not null default 0);
-- Movimientos de stock de insumos (entradas y entregas).
create table if not exists stock_moves(
  id serial primary key, company_id int not null references companies on delete cascade,
  consumable_id int not null references consumables on delete cascade, qty int not null,
  person_id int references people on delete set null,
  cost_center_id int references cost_centers on delete set null,
  note text, at timestamptz not null default now(), username text);
-- Actas de entrega, devolución y renovación de equipos.
create table if not exists actas(
  id serial primary key, company_id int not null references companies on delete cascade,
  number int not null, kind text not null, person_id int references people on delete set null,
  date date not null default current_date, snapshot jsonb not null, unique(company_id, number));
-- Tickets de la mesa de ayuda (más columnas se agregan abajo).
create table if not exists tickets(
  id serial primary key, company_id int not null references companies on delete cascade,
  title text not null, description text, status text not null default 'abierto',
  priority text not null default 'media', requester_id int references people on delete set null,
  asset_id int references assets on delete set null, solution text,
  created_at timestamptz not null default now());
-- Artículos de la base de conocimiento.
create table if not exists articles(
  id serial primary key, company_id int not null references companies on delete cascade,
  title text not null, tags text, body text, visibility text not null default 'ti');
-- VLAN de la red (número, nombre y color).
create table if not exists vlans(
  id serial primary key, company_id int not null references companies on delete cascade,
  vid int not null check (vid between 1 and 4094), name text not null, subnet text, gateway text,
  unique(company_id, vid));
-- Equipos de red monitoreados por ping.
create table if not exists hosts(
  id serial primary key, company_id int not null references companies on delete cascade,
  hostname text not null, ip text, mac text, vlan_id int references vlans on delete set null,
  asset_id int references assets on delete set null, notes text);
create unique index if not exists hosts_ip on hosts(company_id, ip) where ip is not null;
-- Tabla antigua de puertos; hoy los switches usan switches.layout y switch_conns.
create table if not exists switch_ports(
  id serial primary key, company_id int not null references companies on delete cascade,
  switch_id int not null references assets on delete cascade, port text not null,
  mode text not null default 'access', vlan_id int references vlans on delete set null,
  tagged text, host_id int references hosts on delete set null, notes text,
  unique(switch_id, port));
-- Plantillas de etiquetas (tamaño y elementos).
create table if not exists label_templates(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, width_mm int not null, height_mm int not null, elements jsonb not null);
-- Topologías de red dibujadas en el editor (el dibujo va en un JSON).
create table if not exists diagrams(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, data jsonb not null);
-- Archivos subidos (solo el nombre y datos; el contenido está en disco con nombre aleatorio).
create table if not exists files(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, description text, size bigint not null, stored text not null,
  created_at timestamptz not null default now(), username text);
-- Datos de personal ampliados (name se mantiene como nombres + apellidos).
alter table people add column if not exists first_names text;
alter table people add column if not exists last_names text;
alter table people add column if not exists birth_date date;
alter table people add column if not exists hire_date date;
update people set first_names = name where first_names is null;
alter table areas add column if not exists code text;
alter table areas add column if not exists active boolean not null default true;
alter table positions add column if not exists area_id int references areas on delete set null;
alter table positions add column if not exists active boolean not null default true;
alter table people add column if not exists phone text;
alter table people add column if not exists location text;
alter table people add column if not exists boss_id int references people on delete set null;
alter table people add column if not exists status text not null default 'activo';
alter table people add column if not exists termination_date date;
alter table people add column if not exists notes text;
update people set status = 'desvinculado' where not active and status = 'activo';
-- Auditoría: quién cambió qué y cuándo. Solo se agregan filas.
create table if not exists audit_log(
  id serial primary key, company_id int, at timestamptz not null default now(),
  username text, action text not null, module text not null, record text, changes jsonb not null default '[]');
-- Historial de inicios y cierres de sesión, con IP y navegador.
create table if not exists session_log(
  id serial primary key, at timestamptz not null default now(),
  username text, event text not null, detail text, ip text);
alter table sessions add column if not exists created_at timestamptz not null default now();
alter table sessions add column if not exists ip text;
alter table sessions add column if not exists agent text;
-- Marcas de equipos.
create table if not exists brands(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, active boolean not null default true, unique(company_id, name));
-- Modelos de cada marca.
create table if not exists models(
  id serial primary key, company_id int not null references companies on delete cascade,
  brand_id int not null references brands, type_id int references asset_types,
  name text not null, specs text, active boolean not null default true, unique(company_id, brand_id, name));
-- Ubicaciones en árbol (Planta / Bodega / Estante).
create table if not exists locations(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, address text, active boolean not null default true, unique(company_id, name));
-- Proveedores.
create table if not exists suppliers(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, rut text, contact text, phone text, email text,
  active boolean not null default true, unique(company_id, name));
alter table asset_types add column if not exists active boolean not null default true;
alter table assets add column if not exists model_id int references models;
alter table assets add column if not exists location_id int references locations;
alter table locations add column if not exists parent_id int references locations;
alter table locations drop constraint if exists locations_company_id_name_key;
create unique index if not exists locations_name_in_parent on locations(company_id, coalesce(parent_id, 0), name);
-- Catálogo de hardware (marca, modelo, categoría).
create table if not exists hardware(
  id serial primary key, company_id int not null references companies on delete cascade,
  category text not null, name text not null, detail text, active boolean not null default true, unique(company_id, category, name));
-- Catálogo de software con su versión.
create table if not exists software(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, version text, category text not null default 'Otro', publisher text, license text,
  licenses int, expires date, active boolean not null default true);
create unique index if not exists software_name_version on software(company_id, name, coalesce(version, ''));
alter table assets add column if not exists processor_id int references hardware;
alter table assets add column if not exists memory_id int references hardware;
alter table assets add column if not exists storage_id int references hardware;
alter table assets add column if not exists os_id int references software;
alter table assets add column if not exists office_id int references software;
alter table hardware add column if not exists brand text;
alter table hardware drop constraint if exists hardware_company_id_category_name_key;
create unique index if not exists hardware_brand_model on hardware(company_id, category, coalesce(brand, ''), name);
-- Categorías de hardware.
create table if not exists hardware_types(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, unique(company_id, name));
-- Categorías de software.
create table if not exists software_types(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, unique(company_id, name));
-- Listas configurables (por ejemplo "Memoria RAM") que un tipo de equipo puede pedir.
create table if not exists lists(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, type_ids int[] not null default '{}', unique(company_id, name));
-- Opciones de cada lista configurable.
create table if not exists list_options(
  id serial primary key, company_id int not null references companies on delete cascade,
  list_id int not null references lists on delete cascade,
  name text not null, detail text, type_ids int[] not null default '{}', unique(list_id, name));
alter table assets add column if not exists attrs jsonb not null default '{}';
alter table asset_types add column if not exists form jsonb not null default '[]';
alter table consumables add column if not exists sku text;
alter table consumables add column if not exists unit text not null default 'un';
alter table consumables add column if not exists kind text;
alter table consumables add column if not exists compatible text;
alter table consumables add column if not exists active boolean not null default true;
alter table people add column if not exists location_id int references locations;
-- Índices para las consultas frecuentes.
create index if not exists assets_company_id_idx on assets(company_id);
create index if not exists assets_person_id_idx on assets(person_id);
create index if not exists assets_guide_id_idx on assets(guide_id);
create index if not exists asset_events_asset_id_at_idx on asset_events(asset_id, at);
create index if not exists asset_events_company_id_at_idx on asset_events(company_id, at);
create index if not exists people_company_id_idx on people(company_id);
create index if not exists stock_moves_person_id_idx on stock_moves(person_id);
create index if not exists stock_moves_company_id_at_idx on stock_moves(company_id, at);
create index if not exists consumables_company_id_idx on consumables(company_id);
create index if not exists tickets_company_id_idx on tickets(company_id);
create index if not exists actas_person_id_idx on actas(person_id);
create index if not exists list_options_company_id_idx on list_options(company_id);
create index if not exists audit_log_username_idx on audit_log(username);
create index if not exists audit_log_module_idx on audit_log(module);
create index if not exists session_log_username_idx on session_log(username);
create index if not exists sessions_user_id_idx on sessions(user_id);
create index if not exists sessions_expires_idx on sessions(expires);
-- Ficha ampliada del activo.
alter table assets add column if not exists hostname text;
alter table assets add column if not exists owner_area_id int references areas on delete set null;
alter table assets add column if not exists bought_area_id int references areas on delete set null;
alter table assets add column if not exists supplier_id int references suppliers on delete set null;
alter table assets add column if not exists cost int;
alter table assets add column if not exists notes text;
-- Textos legales por tipo de acta (acta_text es el de entrega).
alter table companies add column if not exists acta_return_text text;
alter table companies add column if not exists acta_renewal_text text;
-- Centro de costo: área a la que pertenece y quién responde por él.
alter table cost_centers add column if not exists area_id int references areas on delete set null;
alter table cost_centers add column if not exists manager_id int references people on delete set null;
-- Ficha del proveedor: giro, dirección e identificador interno.
alter table suppliers add column if not exists giro text;
alter table suppliers add column if not exists address text;
alter table suppliers add column if not exists code text;
create unique index if not exists suppliers_code on suppliers(company_id, code);
-- Sesiones: última actividad y, en el registro del inicio, cuándo y por qué terminó.
alter table session_log add column if not exists ended_at timestamptz;
alter table session_log add column if not exists end_reason text;
alter table session_log add column if not exists agent text;
alter table sessions add column if not exists last_seen timestamptz not null default now();
alter table sessions add column if not exists log_id int references session_log on delete set null;
-- Carga de activos y stock: guías de proveedor, ingresos manuales y stock inicial.
alter table guides add column if not exists kind text not null default 'guia';
alter table guides add column if not exists supplier_id int references suppliers on delete set null;
alter table guides add column if not exists invoice text;
alter table guides add column if not exists purchase_order text;
alter table guides add column if not exists reason text;
alter table guides add column if not exists username text;
alter table stock_moves add column if not exists guide_id int references guides on delete set null;
-- Base de conocimiento: autor, área y categoría; se ve «solo yo», «area» o «publica».
alter table articles add column if not exists owner_id int references users on delete set null;
alter table articles add column if not exists area_id int references areas on delete set null;
alter table articles add column if not exists category text;
alter table articles add column if not exists updated_at timestamptz not null default now();
alter table articles alter column visibility set default 'yo';
update articles set visibility = 'publica' where visibility = 'todos';
update articles set visibility = 'area' where visibility = 'ti';
-- Registro de switches y lo conectado en cada puerto.
-- Switches: datos del equipo y su disposición de puertos (layout) y posición en el mapa (map_x, map_y).
create table if not exists switches(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, model text, ip text, location text,
  ports int not null check (ports between 1 and 96), speed text not null default '1G',
  poe_ports int not null default 0, sfp_ports int not null default 0, sfp_speed text not null default '10G',
  host_id int references hosts on delete set null);
create table if not exists switch_conns(
  id serial primary key, company_id int not null references companies on delete cascade,
  switch_id int not null references switches on delete cascade, port int not null,
  peer_switch_id int references switches on delete cascade, peer_port int,
  host_id int references hosts on delete set null, device text, kind text,
  vlan_id int references vlans on delete set null, notes text,
  unique(switch_id, port), unique(peer_switch_id, peer_port));
alter table switches add column if not exists map_x int;
alter table switches add column if not exists map_y int;
-- Monitoreo por ping: resumen diario por host y cada falla. Se copian los datos del equipo
-- para que el historial siga legible aunque el host cambie o se elimine.
alter table hosts add column if not exists device text;
alter table hosts add column if not exists brand text;
alter table hosts add column if not exists model text;
create table if not exists ping_daily(
  id serial primary key, company_id int not null references companies on delete cascade,
  host_id int not null, day date not null, device text, brand text, model text, name text, ip text,
  ok int not null default 0, bad int not null default 0, ms_sum real not null default 0, ms_count int not null default 0,
  unique(company_id, host_id, day));
create table if not exists ping_errors(
  id serial primary key, company_id int not null references companies on delete cascade,
  host_id int not null, at timestamptz not null default now(), device text, brand text, model text, name text, ip text);
create index if not exists ping_errors_company_at on ping_errors(company_id, at);
alter table hosts add column if not exists ping_every text not null default '1 minuto';
-- Entregas por área (persona opcional). Insumos y periféricos van en una hoja de entrega, no en actas.
alter table actas add column if not exists area_id int references areas on delete set null;
create table if not exists deliveries(
  id serial primary key, company_id int not null references companies on delete cascade,
  number int not null, area_id int references areas on delete set null, person_id int references people on delete set null,
  date date not null default current_date, snapshot jsonb not null, unique(company_id, number));
alter table stock_moves add column if not exists area_id int references areas on delete set null;
alter table stock_moves add column if not exists delivery_id int references deliveries on delete set null;
-- Anulación de actas y hojas de entrega: el documento y sus movimientos quedan marcados, no se borran.
alter table actas add column if not exists voided_at timestamptz;
alter table actas add column if not exists voided_by text;
alter table actas add column if not exists void_reason text;
alter table deliveries add column if not exists voided_at timestamptz;
alter table deliveries add column if not exists voided_by text;
alter table deliveries add column if not exists void_reason text;
alter table stock_moves add column if not exists voided boolean not null default false;
alter table guides add column if not exists voided_at timestamptz;
alter table guides add column if not exists voided_by text;
alter table guides add column if not exists void_reason text;
alter table companies add column if not exists favicon text;
-- Mesa de ayuda: categorías, datos ampliados del ticket y el hilo de respuestas y cambios.
create table if not exists ticket_categories(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, active boolean not null default true, unique(company_id, name));
alter table tickets add column if not exists number int;
alter table tickets add column if not exists kind text not null default 'incidente';
alter table tickets add column if not exists category_id int references ticket_categories on delete set null;
alter table tickets add column if not exists assignee_id int references users on delete set null;
alter table tickets add column if not exists channel text not null default 'web';
alter table tickets add column if not exists tags text[] not null default '{}';
alter table tickets add column if not exists due_at timestamptz;
alter table tickets add column if not exists first_response_at timestamptz;
alter table tickets add column if not exists resolved_at timestamptz;
alter table tickets add column if not exists closed_at timestamptz;
alter table tickets add column if not exists updated_at timestamptz not null default now();
alter table tickets alter column status set default 'nuevo';
update tickets set status = 'nuevo' where status = 'abierto';
update tickets t set number = n.rn from (select id, row_number() over (partition by company_id order by id) as rn from tickets) n where t.id = n.id and t.number is null;
create unique index if not exists tickets_number_idx on tickets(company_id, number);
create table if not exists ticket_events(
  id serial primary key, company_id int not null references companies on delete cascade,
  ticket_id int not null references tickets on delete cascade, at timestamptz not null default now(),
  kind text not null, internal boolean not null default false, user_id int references users on delete set null,
  author text, body text, meta jsonb);
create index if not exists ticket_events_ticket_idx on ticket_events(ticket_id, at);
create index if not exists ticket_categories_company_idx on ticket_categories(company_id);
update tickets set due_at = created_at + make_interval(hours => case priority when 'critica' then 4 when 'alta' then 8 when 'baja' then 72 else 24 end) where due_at is null;
-- Tickets por correo: remitente, conversación de Outlook y registro de los mensajes ya atendidos.
alter table tickets add column if not exists source_email text;
alter table tickets add column if not exists source_name text;
alter table tickets add column if not exists mail_conversation text;
create index if not exists tickets_mail_conversation_idx on tickets(company_id, mail_conversation);
create table if not exists mail_seen(
  company_id int not null references companies on delete cascade, message_id text not null,
  status text not null, at timestamptz not null default now(), primary key(company_id, message_id));
-- Equipo entregado con cargador (transformador de corriente).
alter table assets add column if not exists charger boolean not null default false;
-- Accesorios marcados en cada equipo (reemplaza el check de cargador).
alter table assets add column if not exists accessories text[] not null default '{}';
update assets set accessories = array['Cargador (transformador de corriente)'] where charger and not accessories @> array['Cargador (transformador de corriente)'];

-- Fecha de firma del acta (la vigencia corre desde ella)
alter table actas add column if not exists signed_at date;
alter table actas add column if not exists signed_file text;
alter table actas add column if not exists signed_name text;

-- Libreta documental: facturas, garantías, contratos, manuales... (las actas firmadas se listan desde actas)
create table if not exists documents(
  id serial primary key, company_id int not null references companies on delete cascade,
  title text not null, category text not null default 'otro', file_name text not null, stored text not null,
  size bigint not null, asset_id int references assets on delete set null, expires_at date,
  uploaded_by text, created_at timestamptz not null default now());
create index if not exists documents_company on documents(company_id, created_at desc);

-- Switches: se crea el equipo y luego se suman filas de puertos (layout). Sin layout se usa lo anterior.
alter table switches add column if not exists layout jsonb;
alter table switches drop constraint if exists switches_ports_check;
alter table switches add constraint switches_ports_check check (ports between 0 and 96);

-- Respaldos del sistema (base de datos + código). Una fila por ejecución, automática o manual.
create table if not exists system_backups(
  id serial primary key, mode text not null check (mode in ('auto','manual')),
  db_file text, db_size bigint, code_file text, code_size bigint,
  status text not null default 'ok' check (status in ('ok','parcial','error')), error text,
  username text, created_at timestamptz not null default now());
create index if not exists system_backups_created on system_backups(created_at desc);

alter table ping_daily add column if not exists last_ping timestamptz;

alter table companies add column if not exists renewal_warn_days int not null default 30;

create table if not exists alert_settings(
  company_id int primary key references companies on delete cascade,
  enabled boolean not null default false, chat_id text,
  after_fails int not null default 2, repeat_minutes int not null default 0, notify_up boolean not null default true,
  updated_at timestamptz not null default now());
create table if not exists alert_log(
  id serial primary key, company_id int not null references companies on delete cascade,
  at timestamptz not null default now(), kind text not null, detail text, ok boolean not null default true, error text);
create index if not exists alert_log_company_at on alert_log(company_id, at desc);

alter table alert_settings add column if not exists emails text;
alter table alert_log add column if not exists channel text;

alter table alert_settings add column if not exists heartbeat_minutes int not null default 0;
alter table alert_settings add column if not exists heartbeat_last timestamptz;

create table if not exists alert_rules(
  company_id int not null references companies on delete cascade, event text not null,
  telegram boolean not null default true, email boolean not null default true,
  primary key (company_id, event));

create table if not exists backup_settings(
  id int primary key default 1 check (id = 1),
  every_hours int not null, hour int not null, keep_days int not null,
  updated_at timestamptz not null default now());

-- Respaldo de los archivos subidos
alter table system_backups add column if not exists files_file text;
alter table system_backups add column if not exists files_size bigint;

-- Color de los puertos de cada VLAN
alter table vlans add column if not exists color text;

-- Cuentas de envío de avisos (token y clave cifrados; ver server/accounts.js)
create table if not exists notify_accounts(
  id int primary key check (id = 1), telegram_token text, smtp_user text, smtp_password text,
  updated_at timestamptz not null default now());
-- Marca que el valor de .env ya se copió (o que alguien lo cambió en pantalla): así «Quitar» no se deshace al reiniciar.
alter table notify_accounts add column if not exists token_imported boolean not null default false;
alter table notify_accounts add column if not exists smtp_imported boolean not null default false;

-- Ficha ampliada del usuario
alter table users add column if not exists first_names text;
alter table users add column if not exists last_name text;
alter table users add column if not exists rut text;
alter table users add column if not exists email text;
alter table users add column if not exists phone_code text;
alter table users add column if not exists phone text;
alter table users add column if not exists valid_until date;

-- Reportes semanales ya enviados (para no repetirlos)
create table if not exists report_log(
  company_id int not null references companies on delete cascade, report text not null, day date not null,
  primary key (company_id, report, day));

-- Segundo apellido del usuario
alter table users add column if not exists second_last_name text;

-- Clave temporal: obliga a cambiarla en el siguiente ingreso
alter table users add column if not exists must_change_password boolean not null default false;

-- Día y hora de cada reporte semanal
create table if not exists report_schedule(
  company_id int not null references companies on delete cascade, report text not null,
  weekday int not null check (weekday between 1 and 7), time text not null,
  primary key (company_id, report));

-- Perfiles de acceso por empresa
create table if not exists profiles(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, perms jsonb not null default '{}');
alter table users add column if not exists profile_id int references profiles;

-- Mantenedores pasó a permisos por sección: lo que un perfil tenía en general se copia a cada una
update profiles set perms = (perms - 'mantenedores') || jsonb_build_object('m_personas', perms->'mantenedores', 'm_costs', perms->'mantenedores',
  'm_equipos', perms->'mantenedores', 'm_vlans', perms->'mantenedores', 'm_company', perms->'mantenedores') where perms ? 'mantenedores';

-- Buzón de tickets conectado desde la pantalla (el permiso o la clave van cifrados)
create table if not exists mail_accounts(
  company_id int primary key references companies on delete cascade,
  provider text not null check (provider in ('microsoft','google')), email text not null, secret text not null,
  client_id text, tenant text, since timestamptz not null default now(), enabled boolean not null default true,
  domains text not null default '', accept_unknown boolean not null default false,
  ack boolean not null default false, replies boolean not null default true);

-- Adjuntos de los tickets y aviso de vencimiento
create table if not exists ticket_attachments(
  id serial primary key, company_id int not null references companies on delete cascade,
  ticket_id int not null references tickets on delete cascade, name text not null, size int not null, stored text not null,
  internal boolean not null default false, user_id int references users on delete set null, author text,
  created_at timestamptz not null default now());
create index if not exists ticket_attachments_ticket_idx on ticket_attachments(ticket_id);
alter table tickets add column if not exists overdue_notified_at timestamptz;

-- Mantenedores de la mesa de ayuda: plazos por prioridad y respuestas predefinidas
create table if not exists ticket_sla(
  company_id int not null references companies on delete cascade, priority text not null,
  hours int not null check (hours between 1 and 2160), primary key (company_id, priority));
create table if not exists ticket_replies(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, body text not null, active boolean not null default true);

-- Subcategorías de tickets (dos niveles). El nombre ya no es único en toda la empresa, sino dentro de su categoría principal.
alter table ticket_categories add column if not exists parent_id int references ticket_categories on delete restrict;
alter table ticket_categories drop constraint if exists ticket_categories_company_id_name_key;
create unique index if not exists ticket_categories_name_idx on ticket_categories(company_id, coalesce(parent_id, 0), name);

-- Grupos de trabajo de la mesa de ayuda: un usuario puede estar en varios y un ticket se asigna a un grupo
create table if not exists ticket_groups(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, active boolean not null default true, unique(company_id, name));
create table if not exists ticket_group_members(
  group_id int not null references ticket_groups on delete cascade, user_id int not null references users on delete cascade,
  primary key(group_id, user_id));
alter table tickets add column if not exists group_id int references ticket_groups on delete set null;

-- Respaldos a otro servidor (SFTP, FTP, FTPS o carpeta de red). La clave va cifrada.
create table if not exists backup_remote(
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true, dest text not null default 'both' check (dest in ('both','remote')),
  protocol text not null check (protocol in ('sftp','ftp','ftps','smb')), host text not null, port int, dir text not null default '',
  username text not null, secret text, fingerprint text, trust_tls boolean not null default false, updated_at timestamptz not null default now());
alter table system_backups add column if not exists remote_status text;
alter table system_backups add column if not exists remote_error text;
alter table system_backups add column if not exists remote_only boolean not null default false;

-- Paquetes de migración a otro servidor (no automáticos)
create table if not exists migration_packages(
  id serial primary key, created_at timestamptz not null default now(), username text,
  file text, size bigint, status text not null default 'creando' check (status in ('creando','ok','error')), error text);

-- Rendimiento: índices de las consultas más frecuentes (listados por empresa y fecha, tickets por estado/responsable/grupo)
create index if not exists audit_log_company_at on audit_log(company_id, at desc);
create index if not exists audit_log_at on audit_log(at);
create index if not exists session_log_at on session_log(at desc);
create index if not exists tickets_company_status on tickets(company_id, status);
create index if not exists tickets_assignee on tickets(assignee_id) where assignee_id is not null;
create index if not exists tickets_group on tickets(group_id) where group_id is not null;
create index if not exists tickets_requester on tickets(requester_id) where requester_id is not null;
create index if not exists ticket_group_members_user on ticket_group_members(user_id);
create index if not exists sessions_last_seen on sessions(last_seen);

-- Base de conocimiento (estilo GLPI): categorías en árbol, estados, vigencia, valoración, historial y uso en tickets
create table if not exists kb_categories(
  id serial primary key, company_id int not null references companies on delete cascade,
  parent_id int references kb_categories on delete restrict, name text not null, active boolean not null default true);
create unique index if not exists kb_categories_name_idx on kb_categories(company_id, coalesce(parent_id, 0), name);
alter table articles add column if not exists category_id int references kb_categories on delete set null;
alter table articles add column if not exists status text not null default 'publicado' check (status in ('borrador','publicado','archivado'));
alter table articles add column if not exists featured boolean not null default false;
alter table articles add column if not exists summary text;
alter table articles add column if not exists valid_from date;
alter table articles add column if not exists valid_until date;
alter table articles add column if not exists views int not null default 0;
alter table articles add column if not exists helpful int not null default 0;
alter table articles add column if not exists not_helpful int not null default 0;
-- Las categorías que ya estaban escritas a mano pasan a ser categorías de verdad
insert into kb_categories(company_id, name)
  select distinct a.company_id, a.category from articles a where a.category is not null and a.category <> ''
  and not exists (select 1 from kb_categories k where k.company_id = a.company_id and k.parent_id is null and k.name = a.category);
update articles a set category_id = k.id from kb_categories k
  where a.category_id is null and a.category is not null and k.company_id = a.company_id and k.parent_id is null and k.name = a.category;
create table if not exists article_votes(
  article_id int not null references articles on delete cascade, user_id int not null references users on delete cascade,
  helpful boolean not null, at timestamptz not null default now(), primary key(article_id, user_id));
create table if not exists article_versions(
  id serial primary key, article_id int not null references articles on delete cascade, version int not null,
  title text not null, summary text, body text, changed_by text, at timestamptz not null default now());
create index if not exists article_versions_article on article_versions(article_id, version desc);
create table if not exists ticket_articles(
  ticket_id int not null references tickets on delete cascade, article_id int not null references articles on delete cascade,
  username text, at timestamptz not null default now(), primary key(ticket_id, article_id));
create index if not exists ticket_articles_article on ticket_articles(article_id);
create index if not exists articles_company_status on articles(company_id, status);

-- Etiquetas: medidas propias (con decimales) que define cada empresa
alter table label_templates alter column width_mm type double precision;
alter table label_templates alter column height_mm type double precision;
create table if not exists label_sizes(
  id serial primary key, company_id int not null references companies on delete cascade,
  name text not null, width_mm double precision not null check (width_mm between 5 and 1000),
  height_mm double precision not null check (height_mm between 5 and 1000), unique(company_id, name));

-- Verificación en dos pasos por Telegram
alter table users add column if not exists tg_chat_id text;
alter table users add column if not exists tg_2fa boolean not null default false;
alter table users add column if not exists tg_required boolean not null default false;

-- Usuarios que solo pueden iniciar sesión desde el propio servidor (el usuario «admin» queda así la primera vez)
alter table users add column if not exists local_only boolean;
update users set local_only = (username = 'admin') where local_only is null;
alter table users alter column local_only set default false;
alter table users alter column local_only set not null;

-- Comprobante de ingreso manual escaneado (con las etiquetas pegadas).
alter table guides add column if not exists signed_at date;
alter table guides add column if not exists signed_file text;
alter table guides add column if not exists signed_name text;

-- Stock general por ítem, para consultar o conectar reportes desde PostgreSQL. Consumibles, accesorios y periféricos
-- van por cantidad; los activos se cuentan por tipo, marca y modelo (stock = disponibles; el total no incluye bajas).
create or replace view v_stock as
select co.name as empresa, c.company_id, c.id as item_id, c.name as item, c.category as categoria, c.kind as tipo, c.sku,
  c.unit as unidad, c.stock, c.min_stock as stock_minimo, c.stock <= c.min_stock as bajo_minimo,
  coalesce(sum(m.qty) filter (where m.qty > 0 and not m.voided), 0)::int as ingresado,
  coalesce(-sum(m.qty) filter (where m.qty < 0 and not m.voided), 0)::int as entregado,
  c.active as activo, null::int as asignados, null::int as en_reparacion, c.stock as total
from consumables c
join companies co on co.id = c.company_id
left join stock_moves m on m.consumable_id = c.id
group by co.name, c.id
union all
select co.name, a.company_id, null::int, coalesce(nullif(concat_ws(' ', t.name, a.brand, a.model), ''), 'Sin tipo'), 'activo', t.name, null,
  'un', (count(*) filter (where a.status = 'disponible'))::int, null::int, null::boolean, null::int, null::int,
  true, (count(*) filter (where a.status = 'asignado'))::int, (count(*) filter (where a.status = 'reparacion'))::int,
  (count(*) filter (where a.status <> 'baja'))::int
from assets a
join companies co on co.id = a.company_id
left join asset_types t on t.id = a.type_id
group by co.name, a.company_id, t.name, a.brand, a.model;

-- Versiones de los documentos impresos (código, versión y fecha de implementación), para auditoría.
create table if not exists doc_versions(
  id serial primary key, company_id int not null references companies on delete cascade,
  doc_type text not null, code text not null, version text not null, valid_from date not null,
  unique(company_id, doc_type, valid_from));
