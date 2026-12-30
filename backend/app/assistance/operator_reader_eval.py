"""Explicit disabled P09 evaluation entry; no provider, credential or data."""
import argparse

def main(argv=None):
    parser=argparse.ArgumentParser(description='Operator reader source qualification only; live evaluation explicitly held.')
    parser.add_argument('--live',action='store_true')
    parser.add_argument('--synthetic-plan',action='store_true')
    args=parser.parse_args(argv)
    if args.synthetic_plan and not args.live:
        print('Synthetic test source: pytest tests/test_operator_reader_adapter.py tests/test_operator_specialist_adapter.py. No test executed by this plan command; existing _evaluate_native_interpreter.py --synthetic remains separate.')
        return 0
    print('Live operator reader evaluation REFUSED: no individually authorized current source/data, destination, verified account hard cap/count/usage/retention qualification or specialist durable ledger. No configuration, key or provider accessed.')
    return 2

if __name__=='__main__':raise SystemExit(main())
