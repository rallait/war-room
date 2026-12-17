// worldos/initial-forces.mjs — 1939.9.1 开局集群（唯一数据源）
// state.mjs 自举播种与 init-forces.mjs 都从这里读取，避免两份数据漂移。
export const INITIAL_FORCES = [
  // 德国
  { id:'de_north',  faction:'german_empire', name:'北方集团军群',    name_en:'Army Group North',  region_id:'posen',              divisions:14, equipment:0.88, readiness:0.85 },
  { id:'de_south',  faction:'german_empire', name:'南方集团军群',    name_en:'Army Group South',  region_id:'silesia_breslau',    divisions:10, equipment:0.82, readiness:0.78 },
  { id:'de_west',   faction:'german_empire', name:'西方集团军群',    name_en:'Army Group West',   region_id:'rhineland_westphalia', divisions:10, equipment:0.78, readiness:0.70 },
  { id:'de_center', faction:'german_empire', name:'中央预备队',      name_en:'Central Reserve',   region_id:'berlin',             divisions:8,  equipment:0.75, readiness:0.90 },
  { id:'de_air',    faction:'german_empire', name:'第三航空舰队',    name_en:'3rd Air Fleet',     region_id:'berlin',             divisions:4,  equipment:0.90, readiness:0.92 },
  // 苏联
  { id:'ru_west',    faction:'russia', name:'西方特别军区',   name_en:'Western Special MD', region_id:'vilna',         divisions:18, equipment:0.55, readiness:0.50 },
  { id:'ru_south',   faction:'russia', name:'基辅特别军区',   name_en:'Kiev Special MD',    region_id:'kiev',          divisions:12, equipment:0.48, readiness:0.45 },
  { id:'ru_north',   faction:'russia', name:'列宁格勒军区',   name_en:'Leningrad MD',       region_id:'st_petersburg', divisions:8,  equipment:0.50, readiness:0.55 },
  { id:'ru_center',  faction:'russia', name:'内地后备集群',   name_en:'Rear Echelon Center',region_id:'moscow',        divisions:24, equipment:0.62, readiness:0.80 },
  { id:'ru_caucasus',faction:'russia', name:'外高加索军区',   name_en:'Transcaucasian MD', region_id:'tiflis',        divisions:6,  equipment:0.45, readiness:0.50 },
  // 法国
  { id:'fr_north',  faction:'france', name:'第一集团军', name_en:'1st Army', region_id:'nord',                divisions:8,  equipment:0.78, readiness:0.80 },
  { id:'fr_center', faction:'france', name:'第二集团军', name_en:'2nd Army', region_id:'meuse',               divisions:6,  equipment:0.75, readiness:0.75 },
  { id:'fr_maginot',faction:'france', name:'马奇诺防线', name_en:'Maginot Line', region_id:'meurthe_et_moselle',   divisions:10, equipment:0.82, readiness:0.85 },
  { id:'fr_reserve',faction:'france', name:'战略预备队', name_en:'Strategic Reserve', region_id:'ile_de_france',       divisions:6,  equipment:0.80, readiness:0.90 },
  // 英国
  { id:'uk_exp',    faction:'united_kingdom', name:'远征军',    name_en:'BEF',     region_id:'nord',              divisions:4, equipment:0.80, readiness:0.85 },
  { id:'uk_home',   faction:'united_kingdom', name:'本土守备', name_en:'Home Guard', region_id:'london',            divisions:6, equipment:0.82, readiness:0.90 },
  { id:'uk_fleet',  faction:'united_kingdom', name:'皇家海军', name_en:'Royal Navy', region_id:'orkney_shetland',   divisions:3, equipment:0.92, readiness:0.95 },
  // 意大利
  { id:'it_north',  faction:'italy', name:'北方集团军', name_en:'Northern Army Group', region_id:'piedmont_lombardy',    divisions:8, equipment:0.55, readiness:0.60 },
  { id:'it_central',faction:'italy', name:'中央集群',   name_en:'Central Cluster',     region_id:'latium_abruzzi',      divisions:5, equipment:0.50, readiness:0.55 },
  { id:'it_colony', faction:'italy', name:'利比亚驻军', name_en:'Libya Garrison',      region_id:'tripolitania_cyrenaica', divisions:4, equipment:0.45, readiness:0.50 },
  // 罗马尼亚
  { id:'ro_main', faction:'romania', name:'主力部队', name_en:'Main Force',  region_id:'wallachia', divisions:6, equipment:0.45, readiness:0.50 },
  { id:'ro_border',faction:'romania', name:'边防集群', name_en:'Border Cluster', region_id:'moldavia', divisions:3, equipment:0.40, readiness:0.45 },
];
