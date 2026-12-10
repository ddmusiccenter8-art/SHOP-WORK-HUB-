import React from 'react';
import { Languages } from 'lucide-react';
import { LANGUAGES, setLang, useLang, type Lang } from '../../i18n';

export const LanguageSwitcher: React.FC = () => {
  const lang = useLang();
  return (
    <label className="flex items-center gap-1.5 px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 cursor-pointer">
      <Languages className="w-4 h-4 text-slate-400" />
      <select
        aria-label="Language"
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        className="bg-transparent focus:outline-none cursor-pointer"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
};
