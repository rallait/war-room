// worldos/adj.mjs — 邻接表（跨国界关键省份对）+ 地形系数
// 同国内部省份默认互通，不需要列在这里
// 这里只列跨国界 + 关键地形特殊的边界

// ========== 地形系数（进攻方火力修正：× mod）==========
// 守方在山地/要塞的天然优势
export const TERRAIN = {
  plain:    { mod: 1.00, label: '平原' },
  forest:   { mod: 0.85, label: '森林' },
  hill:     { mod: 0.75, label: '丘陵' },
  mountain: { mod: 0.60, label: '山地' },
  fortress: { mod: 0.40, label: '要塞' },    // 马奇诺/科尼斯堡等
  swamp:    { mod: 0.70, label: '沼泽' },     // 白俄罗斯/波罗的海
  desert:   { mod: 0.70, label: '沙漠' },
  coastal:  { mod: 0.90, label: '海岸' },    // 两栖登陆
};

// 默认给每个省分配地形（根据地理位置）
export function getTerrain(provId) {
  const t = PROVINCE_TERRAIN[provId];
  if (t) return TERRAIN[t];
  return TERRAIN.plain;
}

// ========== 跨国界邻接对 ==========
// 每对都是双向的，会自动补反向
// 进攻/调动时，两端省份当前 owner 不同 → 视为跨国界
export const BORDER_PAIRS = [
  // ===== 德国边界 =====
  ['west_prussia', 'posen'],
  ['posen', 'warsaw'],
  ['warsaw', 'piotrkow'],
  ['warsaw', 'lomza_bialystok'],
  ['lomza_bialystok', 'grodno'],
  ['grodno', 'vilna'],
  ['vilna', 'kovno'],
  ['kovno', 'memel'],
  ['memel', 'east_prussia'],
  ['east_prussia', 'danzig'],
  ['danzig', 'west_prussia'],
  ['marienwerder_marienburg', 'west_prussia'],
  ['marienwerder_marienburg', 'dobrzyn_wloclawek'],
  ['dobrzyn_wloclawek', 'kalisz'],
  ['kalisz', 'posen'],
  ['kalisz', 'piotrkow'],
  ['piotrkow', 'kielce'],
  ['kielce', 'warsaw'],
  ['kielce', 'lublin'],
  ['lublin', 'volhynia'],
  ['volhynia', 'tarnopol'],
  ['tarnopol', 'stanislau'],
  ['stanislau', 'east_galicia'],
  ['east_galicia', 'galicia_przemysl'],
  ['galicia_przemysl', 'west_galicia'],
  ['west_galicia', 'bohemian_crown_lands'],
  ['west_galicia', 'kassa'],
  ['kassa', 'carpathian_ruthenia'],
  ['carpathian_ruthenia', 'galicia_przemysl'],

  // 德国 ↔ 捷克/摩拉维亚（吞并后变内部，但先留着）
  ['bohemian_crown_lands', 'silesia_breslau'],
  ['silesia_breslau', 'upper_silesia'],
  ['upper_silesia', 'east_upper_silesia'],
  ['east_upper_silesia', 'west_galicia'],
  ['bohemian_crown_lands', 'bavaria'],

  // 德国 ↔ 奥地利（吞并后变内部）
  ['bavaria', 'tyrol_vorarlberg'],
  ['tyrol_vorarlberg', 'south_tyrol'],
  ['south_tyrol', 'trentino'],
  ['bavaria', 'austria_styria_carniola'],
  ['austria_styria_carniola', 'burgenland'],

  // 德国 ↔ 法国
  ['german_lorraine', 'meurthe_et_moselle'],
  ['german_lorraine', 'meuse'],
  ['upper_alsace', 'belfort'],
  ['lower_alsace', 'upper_alsace'],
  ['southern_rhineland_saar', 'meurthe_et_moselle'],
  ['southern_rhineland_saar', 'luxembourg'],
  ['luxembourg', 'belgian_luxembourg'],
  ['luxembourg', 'southern_rhineland_saar'],
  ['southern_rhineland_saar', 'rhineland_westphalia'],

  // 德国 ↔ 比利时
  ['rhineland_westphalia', 'hainaut_namur'],
  ['rhineland_westphalia', 'liege'],
  ['rhineland_westphalia', 'belgian_luxembourg'],

  // 德国 ↔ 荷兰
  ['rhineland_westphalia', 'gelderland_brabant'],
  ['hanover_holstein', 'holland_zeeland'],

  // 德国 ↔ 丹麦
  ['hanover_holstein', 'jutland_isles'],
  ['north_schleswig', 'jutland_isles'],
  ['north_schleswig', 'hanover_holstein'],

  // 德国 ↔ 瑞士
  ['wuerttemberg_baden_hesse', 'bern_west_switzerland'],
  ['wuerttemberg_baden_hesse', 'eastern_switzerland'],
  ['bavaria', 'eastern_switzerland'],
  ['tyrol_vorarlberg', 'eastern_switzerland'],

  // ===== 苏联边界 =====
  // 苏联 ↔ 波罗的海
  ['st_petersburg', 'southern_finland'],
  ['southern_finland', 'northern_finland'],
  ['northern_finland', 'russian_north'],
  ['kovno', 'vilna_lithuanian'],
  ['kovno', 'mariampol'],
  ['kovno', 'grodno'],
  ['danzig', 'kovno'],
  ['livonia', 'southern_livonia'],
  ['southern_livonia', 'riga'],
  ['riga', 'courland_mitau'],
  ['courland_mitau', 'kovno'],
  ['dvinsk', 'livonia'],
  ['dvinsk', 'kovno'],
  ['estland', 'southern_finland'],
  ['estland', 'st_petersburg'],

  // 苏联 ↔ 波兰（瓜分后苏属东）
  ['grodno', 'brest_litovsk'],
  ['brest_litovsk', 'volhynia'],
  ['brest_litovsk', 'lomza_bialystok'],
  ['lomza_bialystok', 'warsaw'],

  // 苏联 ↔ 罗马尼亚
  ['bessarabia_central', 'moldavia'],
  ['bessarabia_central', 'bessarabia_north'],
  ['bessarabia_north', 'moldavia'],
  ['moldavia', 'bukovina'],
  ['moldavia', 'wallachia'],
  ['bukovina', 'tarnopol'],

  // 苏联 ↔ 匈牙利
  ['bukovina', 'partium'],
  ['carpathian_ruthenia', 'partium'],

  // 苏联 ↔ 高加索/土耳其
  ['kars_oblast', 'erivan'],
  ['kars_oblast', 'vilayet_trebizond'],
  ['kars_oblast', 'ersvurum_bayazid'],
  ['erivan', 'elisabethpol'],
  ['elisabethpol', 'baku'],
  ['tiklis', 'kars_oblast'],
  ['tiklis', 'kutais'],
  ['kutais', 'batu'],
  ['batu', 'vilayet_trebizond'],

  // 苏联 ↔ 伊朗
  ['baku', 'persian_azerbaijan'],
  ['transcaspia', 'khorasan'],
  ['bukhara', 'khorasan'],

  // ===== 意大利边界 =====
  ['piedmont_lombardy', 'savoy'],
  ['piedmont_lombardy', 'bern_west_switzerland'],
  ['eastern_lombardy', 'southern_rhineland_saar'],
  ['western_venetia', 'eastern_lombardy'],
  ['venetia', 'western_venetia'],
  ['venetia', 'friuli'],
  ['friuli', 'cadore'],
  ['cadore', 'trentino'],
  ['trentino', 'east_flanders'],
  ['trentino', 'tyrol_vorarlberg'],

  // 意大利 ↔ 奥匈（吞并后变内部）
  ['eastern_lombardy', 'trentino'],
  ['friuli', 'austrian_littoral'],
  ['austrian_littoral', 'carniola_lower_styria'],

  // ===== 匈牙利 =====
  ['great_hungarian_plain', 'wallachia'],
  ['great_hungarian_plain', 'partium'],
  ['partium', 'transylvania_north'],
  ['partium', 'kassa'],
  ['kassa', 'carpathian_ruthenia'],
  ['upper_hungary', 'burgenland'],
  ['north_transylvania', 'wallachia'],
  ['transylvania_north', 'wallachia'],
  ['transylvania_north', 'bukovina'],

  // ===== 巴尔干 =====
  ['belgrade', 'banat_temesvar'],
  ['belgrade', 'syrmia'],
  ['syrmia', 'croatia_slavonia'],
  ['croatia_slavonia', 'western_bosnia'],
  ['western_bosnia', 'sarajevo'],
  ['sarajevo', 'tuzla'],
  ['tuzla', 'northern_hungary'],
  ['herzegovina', 'dalmatia'],
  ['dalmatia', 'austrian_littoral'],
  ['northern_hungary', 'sarajevo'],
  ['partium', 'sarajevo'],
  ['partium', 'tuzla'],

  ['sofia', 'western_thrace'],
  ['sofia', 'strumica'],
  ['strumica', 'monastir'],
  ['monastir', 'stip'],
  ['stip', 'gevgelija'],
  ['gevgelija', 'thessaly_epirus'],
  ['gevgelija', 'western_macedonia'],
  ['western_macedonia', 'thessaly_epirus'],
  ['thessaly_epirus', 'central_greece_peloponnese'],
  ['thessaly_epirus', 'western_macedonia'],
  ['thessaly_epirus', 'salonika'],
  ['salonika', 'kavala'],
  ['kavala', 'western_thrace'],
  ['western_thrace', 'vilayet_adrianople'],
  ['central_greece_peloponnese', 'imbros_tenedos'],
  ['imbros_tenedos', 'vilayet_adrianople'],

  // ===== 土耳其 =====
  ['vilayet_adrianople', 'constantinople'],
  ['constantinople', 'gallipoli'],
  ['gallipoli', 'sanjak_biga'],
  ['sanjak_biga', 'hudavendigar_aydin'],
  ['sanjak_biga', 'vilayet_adrianople'],
  ['hudavendigar_aydin', 'central_anatolia'],
  ['central_anatolia', 'vilayet_adana'],
  ['vilayet_adana', 'aleppo_zor'],
  ['aleppo_zor', 'urfa_aintab'],
  ['urfa_aintab', 'mosul_kirkuk'],
  ['mosul_kirkuk', 'vilayet_baghdad'],
  ['vilayet_baghdad', 'dulaim_hillah'],
  ['dulaim_hillah', 'kut_al_amara'],
  ['kut_al_amara', 'basra_amara'],
  ['mosul_kirkuk', 'kars_oblast'],
  ['mosul_kirkuk', 'erzevurum_bayazid'],

  // ===== 法国 =====
  ['nord', 'pas_de_calais'],
  ['nord', 'hainaut_namur'],
  ['pas_de_calais', 'somme'],
  ['pas_de_calais', 'nord'],
  ['somme', 'aisne'],
  ['aisne', 'meuse'],
  ['aisne', 'oiseen'],
  ['oiseen', 'aisne'],
  ['oiseen', 'meuse'],
  ['meuse', 'meurthe_et_moselle'],
  ['meuse', 'meurthe_et_moselle'],
  ['meuse', 'german_lorraine'],
  ['meurthe_et_moselle', 'german_lorraine'],
  ['meurthe_et_moselle', 'southern_rhineland_saar'],
  ['meurthe_et_moselle', 'vosges'],
  ['vosges', 'belfort'],
  ['vosges', 'meurthe_et_moselle'],
  ['belfort', 'upper_alsace'],
  ['upper_alsace', 'german_lorraine'],
  ['german_lorraine', 'luxembourg'],
  ['luxembourg', 'belgian_luxembourg'],

  // ===== 罗马尼亚 =====
  ['wallachia', 'moldavia'],
  ['wallachia', 'oltenia'],
  ['wallachia', 'north_transylvania'],
  ['oltenia', 'krasso_szoreny'],
  ['oltenia', 'north_transylvania'],
  ['oltenia', 'partium'],
  ['partium', 'krasso_szoreny'],
  ['partium', 'tuzla'],
  ['moldavia', 'bukovina'],
  ['doebruja', 'south_dobruja'],
  ['south_dobruja', 'eastern_rumelia_thrace'],

  // ===== 比利时 =====
  ['antwerp_limburg', 'brabant'],
  ['antwerp_limburg', 'east_flanders'],
  ['antwerp_limburg', 'gelderland_brabant'],
  ['brabant', 'east_flanders'],
  ['brabant', 'west_flanders'],
  ['brabant', 'liege'],
  ['east_flanders', 'west_flanders'],
  ['west_flanders', 'nord'],
  ['liege', 'rhineland_westphalia'],
  ['liege', 'belgian_luxembourg'],
  ['hainaut_namur', 'nord'],
  ['hainaut_namur', 'brabant'],
  ['hainaut_namur', 'liege'],
];

// 自动建双向 Map（a↔b 等价于 b↔a）
export const ADJACENT = (() => {
  const m = new Map();
  for (const [a, b] of BORDER_PAIRS) {
    if (!m.has(a)) m.set(a, new Set());
    if (!m.has(b)) m.set(b, new Set());
    m.get(a).add(b);
    m.get(b).add(a);
  }
  return m;
})();

export function areAdjacent(a, b) {
  if (a === b) return true;
  return ADJACENT.get(a)?.has(b) ?? false;
}

// 最短路径 BFS（用于调动回合数 + 补给距离）
export function shortestPath(from, to, extraEdges = null) {
  if (from === to) return { path: [from], steps: 0 };
  const queue = [[from, [from]]];
  const visited = new Set([from]);
  const getNeighbors = (id) => {
    const s = new Set(ADJACENT.get(id) || []);
    if (extraEdges?.has(id)) for (const n of extraEdges.get(id)) s.add(n);
    return s;
  };
  while (queue.length) {
    const [cur, path] = queue.shift();
    for (const n of getNeighbors(cur)) {
      if (visited.has(n)) continue;
      visited.add(n);
      const np = [...path, n];
      if (n === to) return { path: np, steps: np.length - 1 };
      queue.push([n, np]);
    }
  }
  return null; // 不可达
}

// ========== 每个省的地形 ==========
// 关键边境省手工分配，其他默认 plain
const PROVINCE_TERRAIN = {
  // 德国边境
  'east_prussia': 'fortress',
  'west_prussia': 'plain',
  'posen': 'plain',
  'upper_silesia': 'hill',
  'east_upper_silesia': 'hill',
  'silesia_breslau': 'hill',
  'bavaria': 'mountain',
  'tyrol_vorarlberg': 'mountain',
  'southern_rhineland_saar': 'fortress',
  'german_lorraine': 'fortress',
  'rhineland_westphalia': 'plain',

  // 马奇诺防线
  'meuse': 'fortress',
  'meurthe_et_moselle': 'fortress',
  'upper_alsace': 'fortress',
  'belfort': 'fortress',
  'vosges': 'mountain',
  'lower_alsace': 'hill',
  'german_lorraine': 'fortress',

  // 波兰边境
  'warsaw': 'plain',
  'lublin': 'plain',
  'volhynia': 'swamp',
  'tarnopol': 'hill',
  'grodno': 'swamp',
  'vilna': 'forest',
  'kovno': 'forest',
  'brest_litovsk': 'swamp',

  // 苏联西部
  'minsk': 'swamp',
  'vitebsk': 'forest',
  'mogilev': 'swamp',
  'moscow': 'plain',
  'smolensk_orel': 'plain',
  'pskov': 'forest',
  'st_petersburg': 'plain',

  // 芬兰
  'southern_finland': 'forest',
  'northern_finland': 'forest',
  'russian_north': 'forest',

  // 波罗的海
  'livonia': 'forest',
  'courland_mitau': 'forest',
  'kovno': 'forest',
  'estland': 'plain',
  'riga': 'coastal',

  // 罗马尼亚
  'wallachia': 'plain',
  'moldavia': 'hill',
  'transylvania_north': 'mountain',
  'partium': 'plain',
  'south_dobruja': 'coastal',

  // 匈牙利
  'great_hungarian_plain': 'plain',
  'kassa': 'hill',

  // 巴尔干
  'belgrade': 'plain',
  'northern_hungary': 'hill',
  'sarajevo': 'mountain',
  'western_bosnia': 'mountain',
  'dalmatia': 'coastal',
  'herzegovina': 'mountain',
  'skopje': 'hill',
  'monastir': 'hill',
  'salonika': 'plain',
  'western_macedonia': 'mountain',
  'kavala': 'coastal',
  'thessaly_epirus': 'mountain',
  'central_greece_peloponnese': 'hill',
  'sofia': 'plain',

  // 意大利
  'piedmont_lombardy': 'plain',
  'eastern_lombardy': 'plain',
  'venetia': 'plain',
  'friuli': 'hill',
  'trentino': 'mountain',
  'south_tyrol': 'mountain',
  'emilia_tuscany': 'hill',
  'latium_abruzzi': 'hill',
  'sicily': 'plain',

  // 瑞士
  'bern_west_switzerland': 'mountain',
  'eastern_switzerland': 'mountain',

  // 土耳其
  'central_anatolia': 'plain',
  'erzevurum_bayazid': 'mountain',
  'mosul_kirkuk': 'desert',
  'aleppo_zor': 'desert',
  'hejaz': 'desert',

  // 高加索
  'tiklis': 'mountain',
  'kars_oblast': 'mountain',
  'baku': 'hill',

  // 荷兰/比利时
  'holland_zeeland': 'coastal',
  'gelderland_brabant': 'plain',
  'antwerp_limburg': 'plain',
  'brabant': 'plain',
  'west_flanders': 'coastal',
  'liege': 'hill',
  'nord': 'plain',
  'pas_de_calais': 'coastal',

  // 丹麦/挪威/瑞典
  'jutland_isles': 'plain',
  'southern_norway': 'mountain',
  'svealand_gotaland': 'plain',

  // 捷克斯洛伐克
  'bohemian_crown_lands': 'hill',
  'west_galicia': 'hill',
  'east_galicia': 'hill',
};
