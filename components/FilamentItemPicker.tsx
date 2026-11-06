import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Ban } from 'lucide-react';
import { FilamentUse, InventoryItem } from '../types';
import { isFilamentItem, itemSwatch, rankItems, shortStock } from '../services/filamentStock';
import { SpoolDot } from './SpoolBadges';

// Choix de l'article de l'inventaire pour une bobine utilisée : pastille de couleur, état du stock,
// seulement les bobines de la même matière (les plus probables en tête), recherche pour le reste.
interface FilamentItemPickerProps {
  use: FilamentUse;
  items: InventoryItem[];
  value: string;                 // id de l'article, '' = ne pas déduire
  onChange: (id: string) => void;
  label: string;                 // nom accessible (« Article de l'inventaire pour PLA Basic · A1 »)
}

const SHOWN = 5;
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const Row: React.FC<{ item: InventoryItem; selected: boolean; onPick: () => void }> = ({ item, selected, onPick }) => (
  <li>
    <button type="button" aria-current={selected || undefined} onClick={onPick}
      className={`w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-50 focus:bg-slate-50 focus:outline-none ${selected ? 'bg-indigo-50/60' : ''}`}>
      <SpoolDot color={itemSwatch(item)} className="w-4 h-4" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-slate-800 truncate">{item.name}</span>
        <span className={`block text-[11px] ${item.quantity === 0 ? 'text-rose-600' : 'text-slate-400'}`}>{shortStock(item)}</span>
      </span>
      {selected && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
    </button>
  </li>
);

const FilamentItemPicker: React.FC<FilamentItemPickerProps> = ({ use, items, value, onChange, label }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const selected = items.find(i => i.id === value);

  const ranked = useMemo(() => rankItems(use, items), [use, items]);
  const list = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return showAll ? ranked : ranked.slice(0, SHOWN);
    // Recherche : filaments d'abord (toutes matières), puis les autres articles
    const hit = (i: InventoryItem) => norm(`${i.name} ${i.brand ?? ''} ${i.color ?? ''}`).includes(q);
    const fil = items.filter(i => isFilamentItem(i) && hit(i)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const other = items.filter(i => !isFilamentItem(i) && hit(i)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    return [...fil, ...other].slice(0, 30);
  }, [query, showAll, ranked, items]);
  const hidden = query.trim() || showAll ? 0 : ranked.length - list.length;

  useEffect(() => { if (open) searchRef.current?.focus(); }, [open]);
  // Fermeture : clic à l'extérieur
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = (id: string) => { onChange(id); setOpen(false); setQuery(''); setShowAll(false); };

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
          {!query.trim() && (
            <p className="px-2 pt-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
              {use.type ? `${use.type} — les plus probables d'abord` : 'Filaments'}
            </p>
          )}
          <ul aria-label={label} className="max-h-64 overflow-y-auto">
            {list.map(it => <Row key={it.id} item={it} selected={it.id === value} onPick={() => pick(it.id)} />)}
            {!list.length && (
              <li className="px-3 py-2 text-xs text-slate-400">
                {query.trim() ? 'Aucun article trouvé.' : `Aucun article ${use.type ?? ''} dans l'inventaire : utilisez la recherche.`}
              </li>
            )}
          </ul>
          {hidden > 0 && (
            <button type="button" onClick={() => setShowAll(true)} className="w-full px-3 py-1.5 text-xs text-indigo-600 hover:bg-slate-50 rounded-lg text-left">
              Afficher les {hidden} autre{hidden > 1 ? 's' : ''} {use.type ?? ''}
            </button>
          )}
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
