// 补全 fix1939.json —— 把 1914 底层数据映射到 1939 实际版图
import fs from 'node:fs';
import path from 'node:path';

const W = 'worlds/zhan-zheng-xin-ji-yuan-2-ou-zhou-0f7t';
const fixPath = path.join(W, 'fix1939.json');
const prov = JSON.parse(fs.readFileSync(path.join(W, 'provinces.json'), 'utf8'));
const old = JSON.parse(fs.readFileSync(fixPath, 'utf8'));

// 1939 版图修正表（不覆盖已有 fix，只补充/修正）
const M = {
  // ===== 奥斯曼 → 土耳其只留安纳托利亚+东色雷斯 =====
  aleppo_zor: 'faction_54',            // 阿勒颇 → 法属叙利亚
  vilayet_damascus: 'faction_54',      // 大马士革
  hauran_kerak: 'faction_54',          // 豪兰与卡拉克
  latakia: 'faction_54',               // 拉塔基亚
  beirut_mount_lebanon: 'faction_54',  // 贝鲁特/黎巴嫩
  sanjak_acre: 'united_kingdom',       // 阿卡 → 英属巴勒斯坦
  sanjak_nablus: 'united_kingdom',     // 纳布卢斯
  mutasarrifate_jerusalem: 'united_kingdom', // 耶路撒冷
  gaza_beersheba: 'united_kingdom',    // 加沙
  mosul_kirkuk: 'faction_57',          // 摩苏尔 → 伊拉克
  vilayet_baghdad: 'faction_57',
  dulaim_hillah: 'faction_57',
  kut_al_amara: 'faction_57',
  basra_amara: 'faction_57',
  sanjak_muntafiq: 'faction_57',
  hejaz: 'faction_66',                 // 汉志 → 沙特(1925吞并)
  yemen_asir: 'faction_66',            // 也门与阿西尔 → 沙特(阿西尔)
  qatar: 'united_kingdom',             // 卡塔尔 → 英保护国

  // ===== 奥匈 → 奥地利/斯洛伐克/南斯拉夫/罗马尼亚/意大利 =====
  trentino: 'italy',                   // 特伦蒂诺 → 意大利(1919)
  south_tyrol: 'italy',                // 南蒂罗尔
  austrian_littoral: 'italy',          // 的里雅斯特
  carinthia: 'german_empire',          // 克恩滕 → 德(1938)
  austria_styria_carniola: 'german_empire', // 维也纳 → 德
  tyrol_vorarlberg: 'german_empire',   // 蒂罗尔 → 德
  burgenland: 'german_empire',         // 布尔根兰 → 德
  carniola_lower_styria: 'faction_61', // 卢布尔雅那 → 南斯拉夫
  bocche_di_cattaro: 'faction_61',     // 科托尔湾 → 南斯拉夫
  dalmatia: 'faction_61',              // 达尔马提亚 → 南斯拉夫
  croatia_slavonia: 'faction_61',      // 克罗地亚 → 南斯拉夫
  syrmia: 'faction_61',                // 斯雷姆
  western_bosnia: 'faction_61',        // 波黑
  tuzla: 'faction_61',
  sarajevo: 'faction_61',
  herzegovina: 'faction_61',
  banat_bacska: 'faction_61',          // 巴奇卡 → 南斯拉夫
  carpathian_ruthenia: 'austro_hungarian_empire', // 喀尔巴阡鲁塞尼亚 → 匈(1939.3)
  bukovina: 'romania',                 // 布科维纳 → 罗马尼亚
  partium: 'austro_hungarian_empire',  // 帕尔蒂乌姆 → 匈
  szekely_land: 'romania',             // 塞克勒 → 罗马尼亚(南特兰西瓦尼亚)
  burzenland: 'romania',
  hermannstadt_hunyad: 'romania',
  banat_temesvar: 'romania',
  krasso_szoreny: 'romania',

  // ===== 芬兰独立 =====
  southern_finland: 'faction_58',
  northern_finland: 'faction_58',

  // ===== 爱尔兰自由邦 =====
  ireland: 'faction_62',

  // ===== 1914 旧派系 → 1939 =====
  belgrade: 'faction_61', macva_valjevo: 'faction_61', sumadija: 'faction_61',
  pozarevac_timok: 'faction_61', nis_vranje: 'faction_61', uzice_raska: 'faction_61',
  kosovo: 'faction_61', uskub: 'faction_61', monastir: 'faction_61',
  stip: 'faction_61', gevgelija: 'faction_61',
  cetinje: 'faction_61', pljevlja_metohija: 'faction_61',
  northern_epirus: 'greece',
  idrisid_asir: 'faction_66', jabal_shammar: 'faction_66', nejd_hasa: 'faction_66',
  inner_oman: 'oman',
  darfur: 'united_kingdom',
  cyrenaican_interior: 'italy',
  dervish_state_taleh: 'italy',
  abyssinia: 'italy',
  newfoundland: 'united_kingdom',
  spitsbergen: 'norway',

  // ===== 比属刚果 =====
  belgian_congo: 'faction_69',

  // ===== 德国殖民地 1919 全失 =====
  togoland: 'united_kingdom',
  western_togoland: 'france',
  kamerun: 'france', western_kamerun: 'france', neukamerun: 'france',
  gea_dar_es_salaam: 'united_kingdom', tanga_moshi: 'united_kingdom',
  tabora_mwanza: 'united_kingdom', ruanda_urundi_ujiji: 'faction_69',
  lindi_iringa: 'united_kingdom',
  damaraland_ovamboland: 'south_africa', gswa_namaqualand: 'south_africa',
};

const out = { ...old };
let added = 0, missing = [];
for (const [rid, f] of Object.entries(M)) {
  if (!prov[rid]) { missing.push(rid); continue; }
  if (!(rid in out)) added++;
  out[rid] = f;
}
// 清理不在 provinces.json 里的无效 key
let removed = 0;
for (const k of Object.keys(out)) {
  if (!prov[k]) { delete out[k]; removed++; }
}
fs.writeFileSync(fixPath, JSON.stringify(out, null, 2));
console.log('✅ fix1939.json 已更新');
console.log('  原条目:', Object.keys(old).length, '→ 新增:', added, '→ 清理无效:', removed, '→ 总计:', Object.keys(out).length);
if (missing.length) console.log('  ⚠️ 不存在的省(已跳过):', missing.join(', '));
