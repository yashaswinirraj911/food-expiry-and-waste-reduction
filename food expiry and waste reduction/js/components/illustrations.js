/**
 * Crisp Vector Food Illustrations
 * Provides custom inline SVG illustrations for all sample products and categories,
 * avoiding broken external image links and ensuring instant offline rendering.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const ILLUSTRATIONS = {
    milk: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M22 14L25 8H39L42 14V52C42 54.2 40.2 56 38 56H26C23.8 56 22 54.2 22 52V14Z" fill="#EFF6FF" stroke="#1E3A8A" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M25 8H39V14H25V8Z" fill="#DBEAFE" stroke="#1E3A8A" stroke-width="2.2" stroke-linejoin="round"/>
      <rect x="22" y="25" width="20" height="17" fill="#3B82F6" opacity="0.18"/>
      <path d="M22 25H42" stroke="#2563EB" stroke-width="2"/>
      <path d="M32 30C32 30 28.5 34.2 28.5 36.5C28.5 38.4 30.1 40 32 40C33.9 40 35.5 38.4 35.5 36.5C35.5 34.2 32 30 32 30Z" fill="#60A5FA" stroke="#1D4ED8" stroke-width="1.6"/>
      <rect x="27" y="5" width="10" height="3" rx="1.5" fill="#16A34A"/>
    </svg>`,

    apples: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M32 18C27 14 15 16 14 31C13 44 21 55 28 55C30.5 55 31.2 53.5 32 53.5C32.8 53.5 33.5 55 36 55C43 55 51 44 50 31C49 16 37 14 32 18Z" fill="#EF4444" stroke="#991B1B" stroke-width="2.2"/>
      <path d="M32 18C32 12 35 8 38 7" stroke="#78350F" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M33 13C38 9 45 10 46 15C41 18 35 17 33 13Z" fill="#22C55E" stroke="#15803D" stroke-width="1.8"/>
      <path d="M21 25C19 29 19 34 20 38" stroke="#FCA5A5" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`,

    bread: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 29C12 20 20 14 32 14C44 14 52 20 52 29C52 32 50 34 48 35V49C48 51.2 46.2 53 44 53H20C17.8 53 16 51.2 16 49V35C14 34 12 32 12 29Z" fill="#FDE68A" stroke="#92400E" stroke-width="2.2"/>
      <path d="M14 28C14 20 21 15 32 15C43 15 50 20 50 28C50 30.5 48.5 32 47 33H17C15.5 32 14 30.5 14 28Z" fill="#F59E0B" opacity="0.45"/>
      <path d="M24 21L28 27M32 20L36 27M40 21L43 26" stroke="#B45309" stroke-width="2" stroke-linecap="round"/>
    </svg>`,

    tomatoes: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="32" cy="36" r="19" fill="#EF4444" stroke="#991B1B" stroke-width="2.2"/>
      <path d="M32 17L28 11L32 13L36 10L34 16L41 15L35 19L39 24L32 20L25 24L29 19L23 15L32 17Z" fill="#16A34A" stroke="#14532D" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M20 31C18.5 34 18.5 38 20 41" stroke="#FCA5A5" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`,

    eggs: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M23 51C16 51 12 45 12 36C12 25 18 14 24 14C30 14 35 25 35 36C35 45 30 51 23 51Z" fill="#FEF3C7" stroke="#B45309" stroke-width="2.2"/>
      <path d="M41 52C34 52 30 46 30 37C30 26 36 16 42 16C48 16 53 26 53 37C53 46 48 52 41 52Z" fill="#FDE68A" stroke="#92400E" stroke-width="2.2"/>
      <path d="M18 27C17 30 17 33 17.5 36" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`,

    yogurt: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M16 20H48L44 52C43.7 54.3 41.8 56 39.5 56H24.5C22.2 56 20.3 54.3 20 52L16 20Z" fill="#FFFFFF" stroke="#15803D" stroke-width="2.2" stroke-linejoin="round"/>
      <rect x="13" y="14" width="38" height="6" rx="3" fill="#22C55E" stroke="#15803D" stroke-width="2"/>
      <path d="M18 32H46L44.8 42H19.2L18 32Z" fill="#DCFCE7"/>
      <circle cx="32" cy="37" r="4" fill="#16A34A"/>
      <path d="M36 9L42 14" stroke="#64748B" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`,

    vegetables: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M32 34C27 34 24 38 24 44V53H40V44C40 38 37 34 32 34Z" fill="#4ADE80" stroke="#166534" stroke-width="2"/>
      <circle cx="24" cy="28" r="10" fill="#22C55E" stroke="#166534" stroke-width="2"/>
      <circle cx="40" cy="28" r="10" fill="#22C55E" stroke="#166534" stroke-width="2"/>
      <circle cx="32" cy="20" r="11" fill="#16A34A" stroke="#14532D" stroke-width="2"/>
      <path d="M29 16C28 14 30 12 32 13" stroke="#BBF7D0" stroke-width="2" stroke-linecap="round"/>
    </svg>`,

    cheese: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M10 30L46 14C50 18 53 23 54 30H10Z" fill="#FDE047" stroke="#A16207" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M10 30H54V48C54 50.2 52.2 52 50 52H14C11.8 52 10 50.2 10 48V30Z" fill="#FACC15" stroke="#A16207" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="22" cy="40" r="4" fill="#FEF08A" stroke="#A16207" stroke-width="1.5"/>
      <circle cx="36" cy="44" r="3" fill="#FEF08A" stroke="#A16207" stroke-width="1.5"/>
      <circle cx="44" cy="36" r="2.5" fill="#FEF08A" stroke="#A16207" stroke-width="1.5"/>
    </svg>`,

    chicken: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M18 22C24 14 38 14 44 21C49 27 46 39 38 43C33 45 27 45 22 41L15 48C13 50 10 49 9 47C8 45 9 42 11 40L18 33C15 29 15 25 18 22Z" fill="#FDBA74" stroke="#9A3412" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="11" cy="49" r="3.5" fill="#FEF3C7" stroke="#9A3412" stroke-width="1.8"/>
      <circle cx="15" cy="52" r="3.5" fill="#FEF3C7" stroke="#9A3412" stroke-width="1.8"/>
      <path d="M31 21C35 21 38 23 39 26" stroke="#FFEDD5" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`,

    beverage: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="20" y="18" width="24" height="36" rx="5" fill="#DCFCE7" stroke="#15803D" stroke-width="2.2"/>
      <path d="M24 10H40L42 18H22L24 10Z" fill="#22C55E" stroke="#15803D" stroke-width="2"/>
      <circle cx="32" cy="36" r="6" fill="#4ADE80" stroke="#15803D" stroke-width="1.8"/>
    </svg>`,

    pantry: `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="17" y="16" width="30" height="38" rx="6" fill="#ECFDF5" stroke="#166534" stroke-width="2.2"/>
      <rect x="20" y="10" width="24" height="6" rx="2" fill="#16A34A" stroke="#14532D" stroke-width="2"/>
      <rect x="22" y="27" width="20" height="14" rx="3" fill="#BBF7D0" stroke="#15803D" stroke-width="1.6"/>
      <path d="M27 34H37" stroke="#14532D" stroke-width="2" stroke-linecap="round"/>
    </svg>`
  };

  function getIllustrationSvg(item) {
    const name = (item.name || '').toLowerCase();
    const key = (item.illustrationKey || '').toLowerCase();
    const category = (item.category || '').toLowerCase();

    if (key && ILLUSTRATIONS[key]) return ILLUSTRATIONS[key];

    if (name.includes('milk')) return ILLUSTRATIONS.milk;
    if (name.includes('apple') || name.includes('fruit') || name.includes('berry')) return ILLUSTRATIONS.apples;
    if (name.includes('bread') || name.includes('bun') || name.includes('loaf') || name.includes('bagel')) return ILLUSTRATIONS.bread;
    if (name.includes('tomato')) return ILLUSTRATIONS.tomatoes;
    if (name.includes('egg')) return ILLUSTRATIONS.eggs;
    if (name.includes('yogurt') || name.includes('curd')) return ILLUSTRATIONS.yogurt;
    if (name.includes('cheese') || name.includes('paneer') || name.includes('butter')) return ILLUSTRATIONS.cheese;
    if (name.includes('chicken') || name.includes('meat') || name.includes('fish')) return ILLUSTRATIONS.chicken;
    if (name.includes('veg') || name.includes('spinach') || name.includes('lettuce') || name.includes('broccoli') || name.includes('carrot')) return ILLUSTRATIONS.vegetables;

    if (category.includes('dairy')) return ILLUSTRATIONS.milk;
    if (category.includes('fruit')) return ILLUSTRATIONS.apples;
    if (category.includes('bakery')) return ILLUSTRATIONS.bread;
    if (category.includes('vegetable')) return ILLUSTRATIONS.vegetables;
    if (category.includes('poultry') || category.includes('meat')) return ILLUSTRATIONS.chicken;
    if (category.includes('egg')) return ILLUSTRATIONS.eggs;
    if (category.includes('beverage')) return ILLUSTRATIONS.beverage;

    return ILLUSTRATIONS.pantry;
  }

  AppNamespace.Illustrations = {
    getIllustrationSvg
  };
})(window);
