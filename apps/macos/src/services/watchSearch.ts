import type { Game } from '@vaaluation/shared-types';
import { lookupWatch, type WatchItem } from '@vaaluation/trade-client';
import { decodeSearch } from '../native/VLTrade';
import { getTradeClient } from './trade';

export function watchSearch(
  game: Game,
  league: string,
  item: WatchItem,
  background = false,
) {
  return lookupWatch(getTradeClient(game), decodeSearch, game, league, item, background);
}
