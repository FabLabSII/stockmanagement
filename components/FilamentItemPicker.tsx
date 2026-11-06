import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Ban } from 'lucide-react';
import { FilamentUse, InventoryItem } from '../types';
import { colorMatch, colorName, isFilamentItem, itemColor, itemSwatch, rankItems, shortStock } from '../services/filamentStock';
import { SpoolDot } from './SpoolBadges';

// Choix de l'article de l'inventaire pour une bobine utilisée : pastille et nom de couleur, état du stock,
// seulement la même matière, en groupes « même couleur » / « couleur non renseignée » / « autres couleurs ».
interface FilamentItemPickerProps {
  use: FilamentUse;
  items: InventoryItem[];
  value: string;                 // id de l'article, '' = ne pas déduire
  onChange: (id: string) => void;
  label: string;                 // nom accessible (« Article de l'inventaire pour PLA Basic · A1 »)
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const Row: React.FC<{ item: InventoryItem; selected: boolean; onPick: () => void }> = ({ item, selected, onPick }) => (
  <li>
    <button type="button" aria-current={selected || undefined} onClick={onPick}
      className={`w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-50 focus:bg-slate-50 focus:outline-none ${selected ? 'bg-indigo-50/60' : ''}`}>
      <SpoolDot color={itemSwatch(item)} className="w-4 h-4" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-slate-800 truncate">{item.name}</span>
        <span className="block text-[11px] text-slate-400">
          {itemColor(item)?.name || <span className="italic">couleur non renseignée</span>} · <span className={item.quantity === 0 ? 'text-rose-600' : ''}>{shortStock(item)}</span>
        </span>
      </span>
      {selected && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
    </button>
  </li>
);

const FilamentItemPicker: React.FC<FilamentItemPickerProps> = ({ use, items, value, onChange, label }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [showOthers, setShowOthers] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const selected = items.find(i => i.id === value);

  const spoolColor = colorName(use.color);
  const ranked = useMemo(() => rankItems(use, items), [use, items]);
  // Groupes (sans recherche) : bobine RFID reconnue, même couleur, couleur non renseignée, autres couleurs
  const groups = useMemo(() => {
    const rfid = ranked.filter(i => use.uuid && i.rfidSpools?.includes(use.uuid));
    const rest = ranked.filter(i => !rfid.includes(i));
    const by = (m: string) => rest.filter(i => colorMatch(use, i) === m);
    return [
      { key: 'rfid', title: 'Bobine RFID déjà reconnue', list: rfid },
      { key: 'same', title: spoolColor ? `Même couleur : ${spoolColor}` : `${use.type ?? 'Filament'}`, list: spoolColor ? by('same') : rest },
      { key: 'unknown', title: 'Couleur non renseignée dans l\'inventaire', list: spoolColor ? by('unknown') : [] },
      { key: 'other', title: 'Autres couleurs', list: spoolColor ? by('other') : [] },
    ].filter(g => g.list.length);
  }, [ranked, use, spoolColor]);
  const othersOnly = groups.every(g => g.key === 'other');
  const searchList = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return [];
    // Recherche : filaments d'abord (toutes matières), puis les autres articles
    const hit = (i: InventoryItem) => norm(`${i.name} ${i.brand ?? ''} ${i.color ?? ''}`).includes(q);
    const fil = items.filter(i => isFilamentItem(i) && hit(i)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const other = items.filter(i => !isFilamentItem(i) && hit(i)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    return [...fil, ...other].slice(0, 30);
  }, [query, items]);

  useEffect(() => { if (open) searchRef.current?.focus(); }, [open]);
  // Fermeture : clic à l'extérieur
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = (id: string) => { onChange(id); setOpen(false); setQuery(''); setShowOthers(false); };

  return (
    <div ref={boxRef} className="min-w-0" onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-left hover:border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none">
        {selected ? (
          <>
            <SpoolDot color={itemSwatch(selected)} className="w-4 h-4" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-slate-800 truncate">{selected.name}</span>
              <span className="block text-[11px] text-slate-400 truncate">{shortStock(selected)}</span>
            </span>
          </>
        ) : (
          <span className="flex-1 text-sm text-slate-400 flex items-center gap-1.5"><Ban className="w-3.5 h-3.5" /> Ne pas déduire</span>
        )}
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-1 rounded-xl border border-slate-200 bg-white shadow-lg p-1.5 space-y-1">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)} aria-label="Rechercher un article"
              placeholder="Rechercher (nom, couleur…)"
              className="w-full pl-8 pr-2 py-1.5 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none" />
          </div>
          <div className="max-h-72 overflow-y-auto space-y-1">
            {query.trim() ? (
              <ul aria-label={label}>
                {searchList.map(it => <Row key={it.id} item={it} selected={it.id === value} onPick={() => pick(it.id)} />)}
                {!searchList.length && <li className="px-3 py-2 text-xs text-slate-400">Aucun article trouvé.</li>}
              </ul>
            ) : !groups.length ? (
              <p className="px-3 py-2 text-xs text-slate-400">Aucun article {use.type ?? ''} dans l'inventaire : utilisez la recherche.</p>
            ) : groups.map(g => {
              const collapsed = g.key === 'other' && !othersOnly && !showOthers;
              return (
                <div key={g.key} data-group={g.key}>
                  <p className="px-2 pt-1 text-[10px] font-black uppercase tracking-widest text-slate-400">{g.title}</p>
                  {collapsed ? (
                    <button type="button" onClick={() => setShowOthers(true)} className="w-full px-3 py-1.5 text-xs text-indigo-600 hover:bg-slate-50 rounded-lg text-left">
                      Afficher {g.list.length} {use.type ?? ''} d'une autre couleur
                    </button>
                  ) : (
                    <ul aria-label={`${label} — ${g.title}`}>
                      {g.list.slice(0, g.key === 'other' ? 12 : 30).map(it => <Row key={it.id} item={it} selected={it.id === value} onPick={() => pick(it.id)} />)}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
          <div className="border-t border-slate-100 pt-1">
            <button type="button" aria-current={!value || undefined} onClick={() => pick('')}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-50 rounded-lg text-left">
              <Ban className="w-3.5 h-3.5" /> Ne pas déduire cette bobine
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default FilamentItemPicker;
