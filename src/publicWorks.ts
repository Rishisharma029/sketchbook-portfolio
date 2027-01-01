import { useEffect, useState } from 'react';
import { fetchPortfolioRemote, fetchSketchbookRemote } from './api';
import { getSketchbookSlug } from './db';
import type { Artwork } from './types';

// Exclude only the original demo entries. New uploads to those books still appear.
const samples: Record<string, string[]> = {
  sb_blue_2024: ['pg_b1','pg_b2','pg_b3','pg_b4'],
  sb_black_2024: ['pg_k1','pg_k2','pg_k3'],
  sb_linen_2025: ['pg_l1','pg_l2'],
};

export function usePublicWorks() {
  const [works,setWorks] = useState<Artwork[]>([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [revision,setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    // Always load the visitor catalog, even when Studio is signed in.
    async function refresh() {
      const site = await fetchPortfolioRemote();
      if (!site) throw new Error();
      const items: Artwork[] = site.collections.flatMap(c=>c.artworks
        .filter(a=>!(/^art_[1-5]$/.test(a.id) && ['col_paper_2024','col_transit_2024'].includes(c.id)))
        .map(a=>({...a,notes:a.notes,collectionId:c.title})));
      const books = site.sketchbooks.filter(b=>!b.locked && b.lockMode !== 'complete' && b.pageCount);
      let failed = false;
      for (let i=0; i<books.length && active; i+=4) {
        await Promise.all(books.slice(i,i+4).map(async summary=>{
          const slug = getSketchbookSlug(summary);
          try {
            const book = await fetchSketchbookRemote(slug);
            if (book.locked || book.lockMode === 'complete') return;
            book.pages.forEach((p,n)=>{
              if (samples[book.id]?.includes(p.id) || !p.imageUrl) return;
              items.push({id:book.id+'/'+p.id, bookSlug:slug, imageId:p.imageId,
                title:p.caption || book.title+' · Page '+(n+1), imageUrl:p.imageUrl,
                collectionId:book.title,year:book.year || '',medium:book.artistUsername || '',
                dimensions:'',createdAt:p.createdAt || book.createdAt});
            });
          } catch { failed = true; }
        }));
      }
      if (!active) return;
      setWorks(items.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0) || a.title.localeCompare(b.title)));
      if (failed) setError('Some public books could not be loaded.');
    }
    refresh().catch(()=>{if(active){setWorks([]);setError('The gallery is unavailable right now.');}})
      .finally(()=>{if(active)setLoading(false);});
    return () => {active=false;};
  },[revision]);
  return {works,loading,error,retry:()=>setRevision(r=>r+1)};
}
