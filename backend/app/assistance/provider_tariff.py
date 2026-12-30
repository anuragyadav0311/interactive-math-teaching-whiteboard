"""Offline integer ceiling quotation only; no app settings, DB, provider or I/O.

Rates are explicitly declared linear currency per million billable units.
Nothing here approves, activates, prices or settles an actual vendor account.
"""
from __future__ import annotations
import argparse
from fractions import Fraction
import json
import re

CATEGORIES=('input','output','image')
MAX_UNIT_RATE_MICROS=1_000_000
MAX_UNITS=32768
_DECIMAL=re.compile(r'(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,12})?\Z',re.ASCII)


class TariffQuoteError(ValueError):pass


def _rate(value):
    if type(value) is not str or not _DECIMAL.fullmatch(value):raise TariffQuoteError('Use an exact nonnegative decimal per-million tariff.')
    rate=Fraction(value)
    if not 0<=rate<=MAX_UNIT_RATE_MICROS:raise TariffQuoteError('Tariff is outside the existing ledger rate bound.')
    return rate


def _ceil(value):return -(-value.numerator//value.denominator)


def _rational(value):return {'numerator':value.numerator,'denominator':value.denominator}


def linear_tariff_quote(currency,per_million,max_units,example_units,*,linear_categories_confirmed=False,accepted_results=None):
    """Exact Fraction arithmetic, conservative per-category ceiling per unit.

    1 currency per million tokens == 1 micro-currency per token. Estimate
    is the declared nominal tariff, not vendor invoice or an approved rate.
    Existing `MeteredPrice` takes integer ceiling rate; this code only quotes
    values, never builds a profile or approval. No unknown minimum fees,
    reasoning/image/stroke or currency conversions silently treated as tokens.
    """
    if linear_categories_confirmed is not True or type(currency) is not str or not re.fullmatch(r'[A-Z]{3}',currency):raise TariffQuoteError('Explicit linear tariff and exact currency required.')
    if any(type(v) is not dict or set(v)!=set(CATEGORIES) for v in (per_million,max_units,example_units)):raise TariffQuoteError('Explicit input, output and image categories required.')
    if accepted_results is not None and (type(accepted_results) is not int or not 0<=accepted_results<=MAX_UNITS):raise TariffQuoteError('Invalid accepted result count.')
    rates={k:_rate(per_million[k]) for k in CATEGORIES};ceilings={k:_ceil(rates[k]) for k in CATEGORIES}
    for k in CATEGORIES:
        maximum=max_units[k];observed=example_units[k]
        if type(maximum) is not int or type(observed) is not int or not 0<=observed<=maximum<=MAX_UNITS or k in ('input','output') and maximum==0:raise TariffQuoteError('Example units must be bounded by the existing category limits.')
    nominal=sum((rates[k]*example_units[k] for k in CATEGORIES),Fraction())
    maximum_nominal=sum((rates[k]*max_units[k] for k in CATEGORIES),Fraction())
    ceiling_reserved=sum(ceilings[k]*max_units[k] for k in CATEGORIES)
    ceiling_observed=sum(ceilings[k]*example_units[k] for k in CATEGORIES)
    return {'currency':currency,'basis':'explicit_linear_currency_per_million_units_only','quoted_rates_per_million':dict(per_million),
            'rate_ceiling_micros_per_unit':ceilings,'maximum_units':dict(max_units),'example_units':dict(example_units),
            'maximum_nominal_estimate_exact_micros':_rational(maximum_nominal),'maximum_reservation_ceiling_micros':ceiling_reserved,
            'example_nominal_estimate_exact_micros':_rational(nominal),'example_nominal_estimate_ceil_micros':_ceil(nominal),
            'example_conservative_ledger_charge_micros':ceiling_observed,'accepted_results':accepted_results,
            'estimated_nominal_micros_per_accepted_result':_rational(nominal/accepted_results) if accepted_results else None,
            'conservative_ledger_micros_per_accepted_result':_rational(Fraction(ceiling_observed,accepted_results)) if accepted_results else None,
            'actual_invoice_micros':None,'approved_budget_micros':None,'operator_approval':False,'activation_allowed':False}


def main(argv=None):
    parser=argparse.ArgumentParser(description='Offline linear tariff estimate; never approves or enables a provider.')
    parser.add_argument('--currency',required=True)
    parser.add_argument('--linear-categories-confirmed',action='store_true')
    for k in CATEGORIES:
        parser.add_argument('--'+k+'-per-million',required=True)
        parser.add_argument('--max-'+k+'-units',type=int,required=True)
        parser.add_argument('--example-'+k+'-units',type=int,required=True)
    parser.add_argument('--accepted-results',type=int)
    args=parser.parse_args(argv)
    try:
        quote=linear_tariff_quote(args.currency,{k:getattr(args,k+'_per_million') for k in CATEGORIES},{k:getattr(args,'max_'+k+'_units') for k in CATEGORIES},{k:getattr(args,'example_'+k+'_units') for k in CATEGORIES},linear_categories_confirmed=args.linear_categories_confirmed,accepted_results=args.accepted_results)
    except TariffQuoteError:
        print('Tariff quotation refused; no approval, budget or provider action.');return 1
    print(json.dumps(quote,sort_keys=True));return 0

if __name__=='__main__':raise SystemExit(main())
