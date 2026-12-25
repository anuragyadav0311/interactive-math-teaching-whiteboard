"""Single bounded stdin→stdout process. Never started as a web server."""
from __future__ import annotations

import json
from pathlib import Path
import sys

# Python -I ignores checkout/PYTHONPATH; explicitly add just the trusted backend.
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))

from app.assistance.isolation import apply_isolation  # noqa: E402

MAX_INPUT=32*1024
MAX_OUTPUT=32*1024


def main():
    # This runs before any bytes from the API are consumed.
    try:
        apply_isolation()
    except Exception:
        return 3
    try:
        from app.assistance.exact import ExactInputError, prepare_exact, GRAMMAR_VERSION
        from app.assistance.symbolic import construct, ENGINE_VERSION
        data=sys.stdin.buffer.read(MAX_INPUT+1)
        if len(data)>MAX_INPUT:return 2
        payload=json.loads(data.decode("utf-8"))
        required={"text","operation","variables","domain","plot_cap","plot_literal"}
        if type(payload) is not dict or not required<=set(payload)<=required|{"action","units","evaluation_point","choice"}:
            return 2
        action=payload.pop("action","prepare")
        units=payload.pop("units",[])
        choice=payload.pop("choice",None)
        if (action not in ("prepare","check","plot") or not isinstance(units,list) or len(units)>3 or
            action=="plot" and choice not in ("residual","two_curves") or action!="plot" and choice is not None):
            return 2
        try:
            problem=prepare_exact(**payload)
            if action=="prepare":
                result={"status":"prepared","prepared":construct(problem)}
            elif action=="plot":
                from app.assistance.checker import check, CHECKER_VERSION
                from app.assistance.plot import build_plot, PLOT_VERSION
                checked=None if problem.operation=="create_graph" else check(problem,units=units)
                proposal=build_plot(problem,choice=choice,units=units,checked=checked)
                result={"status":"plot_complete","prepared":{"original":problem.original,"operation":problem.operation,
                    "variables":list(problem.variables),"domain":problem.domain,"evaluation_point":problem.evaluation_point,
                    "units":units,"grammar_version":GRAMMAR_VERSION,"engine_version":ENGINE_VERSION,
                    "checker_version":CHECKER_VERSION,"plot_version":PLOT_VERSION,"choice":choice},
                    "proposal":proposal,"checked_claims":None if checked is None or checked["status"]!="checked" else checked["claims"]}
            else:
                from app.assistance.checker import check, CHECKER_VERSION
                result=check(problem,units=units)
                if result["status"]=="checked":
                    result={"status":"checked","checked":{**{k:v for k,v in result.items() if k!="status"},
                      "original":problem.original,"operation":problem.operation,"variables":list(problem.variables),
                      "domain":problem.domain,"evaluation_point":problem.evaluation_point,"units":units,
                      "grammar_version":GRAMMAR_VERSION,"engine_version":ENGINE_VERSION,"checker_version":CHECKER_VERSION}}
        except ExactInputError as error:
            result={"status":"unsupported","reason":error.code}
        msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
        if len(msg)>MAX_OUTPUT:
            msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
        sys.stdout.buffer.write(msg)
        sys.stdout.buffer.flush()
        return 0
    except (ValueError,TypeError,KeyError,UnicodeError,RecursionError,MemoryError):
        return 2
    except Exception:
        return 3


if __name__=="__main__":
    sys.exit(main())
