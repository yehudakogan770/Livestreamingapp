// The star that makes something a favorite (store/favorites.ts).

import { toggleFavorite, useFavorites, type FavoriteKind } from '../store/favorites';
import * as I from './icons';

export function StarButton({ kind, id, name, className }: { kind: FavoriteKind; id: string; name: string; className?: string }) {
  const on = useFavorites(kind).includes(id);
  return (
    <button
      type="button"
      className={className ? `star-btn ${className}` : 'star-btn'}
      aria-pressed={on}
      aria-label={on ? `Take ${name} out of Favorites` : `Add ${name} to Favorites`}
      title={on ? 'In Favorites' : 'Add to Favorites'}
      onClick={(e) => {
        e.stopPropagation();
        toggleFavorite(kind, id);
      }}
    >
      <I.Star on={on} />
    </button>
  );
}
