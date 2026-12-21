import React from 'react';
import { LISTING_STATUSES } from '@vaaluation/shared-types';
import type { ListingStatus } from '@vaaluation/shared-types';
import { ChoiceMenu } from './ChoiceMenu';

export function listingStatusLabel(status: ListingStatus): string {
  return status === 'securable'
    ? 'Мгновенный выкуп'
    : status === 'online'
      ? 'Личный обмен'
      : 'Выкуп и личный обмен';
}

/** The button text for each seller filter. */
export function shortListingStatus(status: ListingStatus): string {
  return status === 'securable' ? 'Выкуп' : status === 'online' ? 'Лично' : 'Все';
}

/**
 * Which sellers a price check counts: Instant Buyout, In Person, or both.
 * In Person listings can be bait from sellers who never answer, so Instant
 * Buyout is the more reliable price.
 */
export function SellersMenu({
  status,
  onChange,
  opensUp,
  disabled,
  size,
}: {
  status: ListingStatus;
  onChange: (status: ListingStatus) => void;
  opensUp?: boolean;
  disabled?: boolean;
  size?: 'chip' | 'page';
}) {
  return (
    <ChoiceMenu
      name="Продавцы"
      label={shortListingStatus(status)}
      choices={LISTING_STATUSES.map((id) => ({ id, label: listingStatusLabel(id) }))}
      selected={status}
      onChange={(id) => onChange(id as ListingStatus)}
      opensUp={opensUp}
      disabled={disabled}
      size={size}
    />
  );
}
