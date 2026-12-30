/*
 * Who is responsible for GameHub, as shown in the privacy notice. Still open, see hub #3.
 *
 * This repository is public, so only put in what may be read by everyone. Two people: both names, one
 * address they can both be reached at. A company: its registered name and address. The texts adapt.
 */
export interface Operator {
  /** Full names, or one company. Empty: the notice only says that two people run GameHub. */
  names: string[];
  /** Postal address, one line per entry. Empty: left out. */
  address: string[];
  email: string;
}

export const OPERATOR: Operator = {
  names: [],
  address: [],
  email: 'contact@gamehubdb.io',
};
