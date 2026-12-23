import React, { useEffect, useMemo, useState } from 'react';
import type { DataItem } from 'element-china-area-data';

let cachedRegionData: DataItem[] | null = null;
let regionDataPromise: Promise<DataItem[]> | null = null;

function loadRegionData(): Promise<DataItem[]> {
  if (cachedRegionData) return Promise.resolve(cachedRegionData);
  if (!regionDataPromise) {
    regionDataPromise = import('element-china-area-data').then((mod) => {
      cachedRegionData = mod.regionData;
      return mod.regionData;
    });
  }
  return regionDataPromise;
}

export interface ChinaRegionSelectProps {
  value: string;
  onChange: (region: string) => void;
  className?: string;
  size?: 'sm' | 'md';
}

const PLACEHOLDER_LABELS = new Set([
  '市辖区',
  '县',
  '省直辖县级行政区划',
  '自治区直辖县级行政区划',
]);

function normalizeText(raw: string): string {
  return raw.replace(/[\s·,/\\-]+/g, '').trim();
}

function matchItem(items: DataItem[], haystack: string): DataItem | undefined {
  if (!haystack) return undefined;
  const exact = items.find((it) => haystack.includes(normalizeText(it.label)));
  if (exact) return exact;
  return items.find((it) => {
    const short = normalizeText(it.label).replace(/(省|市|特别行政区|壮族自治区|回族自治区|维吾尔自治区|自治区|自治州|地区|盟)$/g, '');
    return short.length >= 2 && haystack.includes(short);
  });
}

function formatRegion(province?: DataItem, city?: DataItem, district?: DataItem): string {
  const parts: string[] = [];
  if (province?.label) parts.push(province.label);
  if (city?.label && !PLACEHOLDER_LABELS.has(city.label) && !parts.includes(city.label)) {
    parts.push(city.label);
  }
  if (district?.label && !PLACEHOLDER_LABELS.has(district.label) && !parts.includes(district.label)) {
    parts.push(district.label);
  }
  return parts.join(' · ');
}

function parseSelection(
  regionData: DataItem[],
  rawValue: string,
): {
  provinceCode: string;
  cityCode: string;
  districtCode: string;
} {
  const fallbackProv = regionData.find((p) => p.label.startsWith('广东')) ?? regionData[0];
  const fallbackCity = fallbackProv.children?.find((c) => c.label.startsWith('深圳')) ?? fallbackProv.children?.[0];
  const fallbackDist = fallbackCity?.children?.find((d) => d.label.startsWith('南山')) ?? fallbackCity?.children?.[0];

  const clean = normalizeText(rawValue || '');
  if (!clean) {
    return {
      provinceCode: fallbackProv.value,
      cityCode: fallbackCity?.value ?? '',
      districtCode: fallbackDist?.value ?? '',
    };
  }

  const prov = matchItem(regionData, clean) ?? fallbackProv;
  const cities = prov.children ?? [];
  let city = matchItem(cities, clean);
  let district: DataItem | undefined;

  if (city) {
    const dists = city.children ?? [];
    district = matchItem(dists, clean) ?? dists[0];
  } else {
    // Support strings that skipped placeholder city nodes like "北京市 · 朝阳区"
    for (const c of cities) {
      const foundDist = matchItem(c.children ?? [], clean);
      if (foundDist) {
        city = c;
        district = foundDist;
        break;
      }
    }
    if (!city) {
      city = cities[0];
      district = city?.children?.[0];
    }
  }

  return {
    provinceCode: prov.value,
    cityCode: city?.value ?? '',
    districtCode: district?.value ?? '',
  };
}

function friendlyCityLabel(province: DataItem, city: DataItem): string {
  if (city.label === '市辖区') return province.label;
  if (city.label === '县') return `${province.label}（下辖县）`;
  if (city.label === '省直辖县级行政区划') return '省直辖县级';
  if (city.label === '自治区直辖县级行政区划') return '自治区直辖县级';
  return city.label;
}

export const ChinaRegionSelect: React.FC<ChinaRegionSelectProps> = ({
  value,
  onChange,
  className = '',
  size = 'md',
}) => {
  const [regionData, setRegionData] = useState<DataItem[] | null>(cachedRegionData);

  useEffect(() => {
    if (regionData) return;
    let cancelled = false;
    void loadRegionData().then((data) => {
      if (!cancelled) setRegionData(data);
    });
    return () => {
      cancelled = true;
    };
  }, [regionData]);

  const selection = useMemo(
    () => (regionData && regionData.length > 0 ? parseSelection(regionData, value) : null),
    [regionData, value],
  );
  const province = useMemo(
    () => (regionData && selection ? regionData.find((p) => p.value === selection.provinceCode) ?? regionData[0] : undefined),
    [regionData, selection],
  );
  const cities = province?.children ?? [];
  const city = useMemo(
    () => (selection ? cities.find((c) => c.value === selection.cityCode) ?? cities[0] : undefined),
    [cities, selection],
  );
  const districts = city?.children ?? [];
  const district = useMemo(
    () => (selection ? districts.find((d) => d.value === selection.districtCode) ?? districts[0] : undefined),
    [districts, selection],
  );

  const selectCls =
    size === 'sm'
      ? 'w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] disabled:bg-[#F1F5F9] disabled:text-[#94A3B8]'
      : 'w-full min-w-0 rounded-xl border border-[#CBD5E1] bg-white px-2.5 py-2 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] disabled:bg-[#F1F5F9] disabled:text-[#94A3B8]';

  if (!regionData || !province) {
    const parts = (value || '广东省 · 深圳市 · 南山区').split(/\s*·\s*/);
    return (
      <div className={`grid grid-cols-3 gap-2 ${className}`}>
        <select aria-label="省份 / 直辖市" disabled className={selectCls}>
          <option>{parts[0] || '加载省份…'}</option>
        </select>
        <select aria-label="城市 / 州 / 盟" disabled className={selectCls}>
          <option>{parts[1] || '加载城市…'}</option>
        </select>
        <select aria-label="区 / 县 / 县级市" disabled className={selectCls}>
          <option>{parts[2] || '加载区县…'}</option>
        </select>
      </div>
    );
  }

  const handleProvinceChange = (nextCode: string) => {
    const nextProv = regionData.find((p) => p.value === nextCode);
    if (!nextProv) return;
    const nextCity = nextProv.children?.[0];
    const nextDist = nextCity?.children?.[0];
    onChange(formatRegion(nextProv, nextCity, nextDist));
  };

  const handleCityChange = (nextCode: string) => {
    const nextCity = cities.find((c) => c.value === nextCode);
    if (!nextCity) return;
    const nextDist = nextCity.children?.[0];
    onChange(formatRegion(province, nextCity, nextDist));
  };

  const handleDistrictChange = (nextCode: string) => {
    const nextDist = districts.find((d) => d.value === nextCode);
    onChange(formatRegion(province, city, nextDist));
  };

  return (
    <div className={`grid grid-cols-3 gap-2 ${className}`}>
      <select
        aria-label="省份 / 直辖市"
        value={province.value}
        onChange={(e) => handleProvinceChange(e.target.value)}
        className={selectCls}
      >
        {regionData.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </select>
      <select
        aria-label="城市 / 州 / 盟"
        value={city?.value ?? ''}
        disabled={cities.length === 0}
        onChange={(e) => handleCityChange(e.target.value)}
        className={selectCls}
      >
        {cities.length === 0 ? (
          <option value="">直辖</option>
        ) : (
          cities.map((c) => (
            <option key={c.value} value={c.value}>
              {friendlyCityLabel(province, c)}
            </option>
          ))
        )}
      </select>
      <select
        aria-label="区 / 县 / 县级市"
        value={district?.value ?? ''}
        disabled={districts.length === 0}
        onChange={(e) => handleDistrictChange(e.target.value)}
        className={selectCls}
      >
        {districts.length === 0 ? (
          <option value="">无下辖区县</option>
        ) : (
          districts.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))
        )}
      </select>
    </div>
  );
};
