"""Exact offline tariff math: synthetic prices only, no settings/provider."""
import json
import pytest
from app.assistance.provider_tariff import linear_tariff_quote, TariffQuoteError, main

RATES={'input':'0.75','output':'4.50','image':'0'}
UNITS={'input':2000,'output':500,'image':0}

def test_fraction_estimate_and_conservative_category_ceiling_are_distinct():
    q=linear_tariff_quote('XTS',RATES,UNITS,UNITS,linear_categories_confirmed=True,accepted_results=1)
    assert q['rate_ceiling_micros_per_unit']=={'input':1,'output':5,'image':0}
    assert q['example_nominal_estimate_exact_micros']=={'numerator':3750,'denominator':1}
    assert q['maximum_reservation_ceiling_micros']==q['example_conservative_ledger_charge_micros']==4500
    assert q['actual_invoice_micros'] is None and q['approved_budget_micros'] is None and not q['operator_approval'] and not q['activation_allowed']
    assert q['estimated_nominal_micros_per_accepted_result']=={'numerator':3750,'denominator':1} and q['conservative_ledger_micros_per_accepted_result']=={'numerator':4500,'denominator':1}
    zero=linear_tariff_quote('XTS',{'input':'0.000000000001','output':'0.005','image':'0'}, {'input':1,'output':2,'image':0},{'input':1,'output':1,'image':0},linear_categories_confirmed=True,accepted_results=0)
    assert zero['example_nominal_estimate_exact_micros']=={'numerator':5000000001,'denominator':1000000000000}
    assert zero['example_nominal_estimate_ceil_micros']==1 and zero['maximum_reservation_ceiling_micros']==3 and zero['example_conservative_ledger_charge_micros']==2 and zero['estimated_nominal_micros_per_accepted_result'] is None

@pytest.mark.parametrize('bad',[0.75,'-1','1e-3','NaN','Infinity','0.0000000000001','1000000.1',' 0.75','+1',True])
def test_invalid_or_unsupported_rate_never_rounds_down(bad):
    with pytest.raises(TariffQuoteError):linear_tariff_quote('XTS',{**RATES,'input':bad},UNITS,UNITS,linear_categories_confirmed=True)

def test_unknown_billed_category_no_automatic_budget_or_approval():
    for bad in [{**RATES,'reasoning':'0'},{**RATES,'minimum_fee':'0'},{'input':'0.75','output':'4.50'}]:
        with pytest.raises(TariffQuoteError):linear_tariff_quote('XTS',bad,UNITS,UNITS,linear_categories_confirmed=True)
    with pytest.raises(TariffQuoteError):linear_tariff_quote('XTS',RATES,UNITS,UNITS)
    with pytest.raises(TariffQuoteError):linear_tariff_quote('XTS',RATES,UNITS,{**UNITS,'output':501},linear_categories_confirmed=True)
    with pytest.raises(TariffQuoteError):linear_tariff_quote('XTS',RATES,UNITS,{**UNITS,'image':True},linear_categories_confirmed=True)

def test_offline_command_requires_explicit_categories(capsys):
    args=['--currency','XTS','--input-per-million','0.75','--output-per-million','4.50','--image-per-million','0','--max-input-units','2000','--max-output-units','500','--max-image-units','0','--example-input-units','2000','--example-output-units','500','--example-image-units','0']
    assert main(args)==1;assert 'refused' in capsys.readouterr().out
    assert main([*args,'--linear-categories-confirmed'])==0;q=json.loads(capsys.readouterr().out);assert q['maximum_reservation_ceiling_micros']==4500 and not q['activation_allowed']
