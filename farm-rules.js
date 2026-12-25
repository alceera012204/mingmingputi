'use strict';

const CROPS = Object.freeze({
  wheat: { age: 7, seed: 'wheat_seeds', soil: 'farmland', produce: 'wheat' },
  carrots: { age: 7, seed: 'carrot', soil: 'farmland', produce: 'carrot' },
  potatoes: { age: 7, seed: 'potato', soil: 'farmland', produce: 'potato' },
  beetroots: { age: 3, seed: 'beetroot_seeds', soil: 'farmland', produce: 'beetroot' },
  nether_wart: { age: 3, seed: 'nether_wart', soil: 'soul_sand', produce: 'nether_wart' },
  sweet_berry_bush: { age: 3, seed: 'sweet_berries', produce: 'sweet_berries', mode: 'pick' },
  cave_vines: { seed: 'glow_berries', produce: 'glow_berries', mode: 'berries' },
  cave_vines_plant: { seed: 'glow_berries', produce: 'glow_berries', mode: 'berries' },
  pumpkin: { seed: 'pumpkin_seeds', produce: 'pumpkin', mode: 'fruit', stem: 'attached_pumpkin_stem' },
  melon: { seed: 'melon_seeds', produce: 'melon_slice', mode: 'fruit', stem: 'attached_melon_stem' },
  sugar_cane: { seed: 'sugar_cane', produce: 'sugar_cane', mode: 'column' },
  cactus: { seed: 'cactus', produce: 'cactus', mode: 'column' },
  bamboo: { seed: 'bamboo', produce: 'bamboo', mode: 'column' },
  kelp: { seed: 'kelp', produce: 'kelp', mode: 'kelp' },
  kelp_plant: { seed: 'kelp', produce: 'kelp', mode: 'kelp' },
  cocoa: { age: 2, seed: 'cocoa_beans', produce: 'cocoa_beans', mode: 'cocoa' },
  torchflower: { seed: 'torchflower_seeds', produce: 'torchflower', soil: 'farmland', mode: 'flower' },
  pitcher_crop: { age: 4, seed: 'pitcher_pod', produce: 'pitcher_plant', soil: 'farmland' }
});
const FARM_ITEMS = new Set(Object.values(CROPS).flatMap(r => [r.seed, r.produce]));
const EDIBLE = new Set([
  'bread', 'apple', 'golden_carrot', 'carrot', 'potato', 'baked_potato', 'beetroot',
  'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken',
  'cooked_rabbit', 'cooked_cod', 'cooked_salmon', 'melon_slice', 'pumpkin_pie',
  'cookie', 'sweet_berries', 'glow_berries', 'dried_kelp', 'beef', 'porkchop',
  'mutton', 'rabbit', 'cod', 'salmon', 'mushroom_stew', 'rabbit_stew',
  'beetroot_soup', 'honey_bottle'
]);
const HOSTILES = new Set((
  'zombie zombie_villager husk drowned skeleton stray bogged wither_skeleton ' +
  'creeper spider cave_spider silverfish endermite slime magma_cube witch phantom ' +
  'blaze ghast guardian elder_guardian pillager vindicator evoker ravager vex ' +
  'shulker hoglin zoglin piglin_brute warden breeze'
).split(' '));
const materialRank = { golden: 1, wooden: 2, stone: 3, iron: 4, diamond: 5, netherite: 6, leather: 1, chainmail: 3, turtle: 4 };
const dimensionName = d => String(d || '').replace(/^minecraft:/, '');
const keyOf = p => [p.x, p.y, p.z].join(',');
const isAir = b => ['air', 'cave_air', 'void_air'].includes(b?.name);
const mature = b => {
  const r = CROPS[b?.name], props = b?.getProperties?.() || {};
  if (!r) return false;
  if (r.mode === 'berries') return props.berries === true || props.berries === 'true';
  if (['column', 'kelp', 'fruit', 'flower'].includes(r.mode)) return true;
  return props.half !== 'upper' && Number(props.age) >= r.age;
};
const inArea = (p, home, radius, height) => !!p &&
  Math.hypot(p.x - home.x, p.z - home.z) <= radius &&
  Math.abs(p.y - home.y) <= height;
const total = (items, name) => items.filter(i => i.name === name).reduce((s, i) => s + i.count, 0);
const reserve = (name, cfg) => {
  if (!FARM_ITEMS.has(name)) return Infinity;
  if (['carrot', 'potato', 'beetroot'].includes(name)) return Math.max(cfg.seedReserve, cfg.foodReserve);
  if (Object.values(CROPS).some(r => r.seed === name)) return cfg.seedReserve;
  return name === 'wheat' ? 9 : 0;
};
const surplus = (items, name, cfg) => Math.max(0, total(items, name) - reserve(name, cfg));
function chooseFood(items, registry, hunger, seedReserve) {
  return items.filter(i => EDIBLE.has(i.name) &&
    (!['carrot','potato','beetroot','sweet_berries','glow_berries'].includes(i.name) ||
      total(items, i.name) > seedReserve || hunger <= 6))
    .sort((a, b) => score(b) - score(a))[0];
  function score(i) {
    const info = registry?.foodsByName?.[i.name];
    return Math.min(20 - hunger, Number(info?.foodPoints) || 1) +
      (Number(info?.saturation) || 0);
  }
}
function bestWeapon(items) {
  return items.filter(i => /_(sword|axe)$/.test(i.name)).sort((a,b) =>
    Number(b.name.endsWith('_sword')) - Number(a.name.endsWith('_sword')) ||
    (materialRank[b.name.split('_')[0]] || 0) - (materialRank[a.name.split('_')[0]] || 0) ||
    (a.durabilityUsed || 0) - (b.durabilityUsed || 0))[0];
}
function matchesFruitStem(fruit, stem, facing) {
  const rule = CROPS[fruit];
  if (rule?.mode !== 'fruit' || !stem) return false;
  const props = stem.getProperties?.() || {};
  return (stem.name === rule.stem && props.facing === facing) ||
    (stem.name === fruit + '_stem' && Number(props.age) === 7);
}
function matchingChest(items, name) {
  // Do not mix unrelated item types or take anything from arbitrary chests.
  return items.length > 0 &&
    items.every(i => i.name === name);
}
module.exports = { matchesFruitStem, CROPS, FARM_ITEMS, EDIBLE, HOSTILES, dimensionName, keyOf, isAir, mature, inArea, total, surplus, reserve, chooseFood, bestWeapon, matchingChest, materialRank };
