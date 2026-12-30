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
        # A separate structured action cannot fall through to the one-variable
        # text parser. It uses the same isolated process and byte/time limits.
        if type(payload) is dict and payload.get("action")=="check_system":
            if set(payload)!={"action","system"}:return 2
            from app.assistance.linear_systems import parse_system,solve_system,SystemError
            try:
                result={"status":"checked","checked":solve_system(parse_system(payload["system"]))}
            except SystemError:
                result={"status":"unsupported","reason":"unsupported_system"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_integral":
            if set(payload)!={"action","integral"}:return 2
            from app.assistance.polynomial_integrals import parse_integral,solve_integral,verify_symbolic_identity,IntegralError
            try:
                integral=parse_integral(payload["integral"])
                result={"status":"checked","checked":verify_symbolic_identity(integral,solve_integral(integral))}
            except IntegralError:
                result={"status":"unsupported","reason":"unsupported_integral"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_finite":
            if set(payload)!={"action","finite"}:return 2
            from app.assistance.finite_math import parse_task,solve_finite,FiniteMathError
            try:
                result={"status":"checked","checked":solve_finite(parse_task(payload["finite"]))}
            except FiniteMathError:
                result={"status":"unsupported","reason":"unsupported_finite_math"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_number":
            if set(payload)!={"action","number"}:return 2
            from app.assistance.number_theory import parse_number_task,solve_number,NumberTheoryError
            try:
                result={"status":"checked","checked":solve_number(parse_number_task(payload["number"]))}
            except NumberTheoryError:
                result={"status":"unsupported","reason":"unsupported_number_theory"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_logic":
            if set(payload)!={"action","logic"}:return 2
            from app.assistance.propositional_logic import parse_logic,solve_logic,LogicError
            try:
                result={"status":"checked","checked":solve_logic(parse_logic(payload["logic"]))}
            except LogicError:
                result={"status":"unsupported","reason":"unsupported_propositional_logic"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_partition":
            if set(payload)!={"action","partition"}:return 2
            from app.assistance.partition_probability import parse_partition,solve_partition,PartitionError
            try:
                result={"status":"checked","checked":solve_partition(parse_partition(payload["partition"]))}
            except PartitionError:
                result={"status":"unsupported","reason":"unsupported_partition_probability"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_matrix_task":
            if set(payload)!={"action","matrix_task"}:return 2
            from app.assistance.matrix_basics import parse_matrix_task,solve_matrix_task,MatrixTaskError
            try:
                result={"status":"checked","checked":solve_matrix_task(parse_matrix_task(payload["matrix_task"]))}
            except MatrixTaskError:
                result={"status":"unsupported","reason":"unsupported_matrix_basics"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_geometry":
            if set(payload)!={"action","geometry"}:return 2
            from app.assistance.vector_geometry import parse_geometry,solve_geometry,GeometryError
            try:
                result={"status":"checked","checked":solve_geometry(parse_geometry(payload["geometry"]))}
            except GeometryError:
                result={"status":"unsupported","reason":"unsupported_vector_geometry"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_inequality":
            if set(payload)!={"action","inequality"}:return 2
            from app.assistance.linear_inequalities import parse_inequality,solve_inequality,InequalityError
            try:
                result={"status":"checked","checked":solve_inequality(parse_inequality(payload["inequality"]))}
            except InequalityError:
                result={"status":"unsupported","reason":"unsupported_linear_inequality"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_unit_circle":
            if set(payload)!={"action","unit_circle"}:return 2
            from app.assistance.unit_circle import parse_unit_circle,solve_unit_circle,UnitCircleError
            try:
                result={"status":"checked","checked":solve_unit_circle(parse_unit_circle(payload["unit_circle"]))}
            except UnitCircleError:
                result={"status":"unsupported","reason":"unsupported_unit_circle"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_surface":
            if set(payload)!={"action","surface"}:return 2
            from app.assistance.quadratic_surfaces import parse_surface,solve_surface,SurfaceError
            try:
                result={"status":"checked","checked":solve_surface(parse_surface(payload["surface"]))}
            except SurfaceError:
                result={"status":"unsupported","reason":"unsupported_quadratic_surfaces"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_series":
            if set(payload)!={"action","series"}:return 2
            from app.assistance.infinite_series import parse_series,solve_series,SeriesError
            try:
                result={"status":"checked","checked":solve_series(parse_series(payload["series"]))}
            except SeriesError:
                result={"status":"unsupported","reason":"unsupported_infinite_series"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_area":
            if set(payload)!={"action","area"}:return 2
            from app.assistance.polynomial_area import parse_area,solve_area,AreaError
            try:
                result={"status":"checked","checked":solve_area(parse_area(payload["area"]))}
            except AreaError:
                result={"status":"unsupported","reason":"unsupported_polynomial_area"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_tangent":
            if set(payload)!={"action","tangent"}:return 2
            from app.assistance.tangent_lines import parse_tangent,solve_tangent,TangentError
            try:
                result={"status":"checked","checked":solve_tangent(parse_tangent(payload["tangent"]))}
            except TangentError:
                result={"status":"unsupported","reason":"unsupported_tangent_line"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_limit":
            if set(payload)!={"action","limit"}:return 2
            from app.assistance.finite_limits import parse_limit,solve_limit,LimitError
            try:
                result={"status":"checked","checked":solve_limit(parse_limit(payload["limit"]))}
            except LimitError:
                result={"status":"unsupported","reason":"unsupported_finite_limit"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_sequence":
            if set(payload)!={"action","sequence"}:return 2
            from app.assistance.finite_sequences import parse_sequence,solve_sequence,SequenceError
            try:
                result={"status":"checked","checked":solve_sequence(parse_sequence(payload["sequence"]))}
            except SequenceError:
                result={"status":"unsupported","reason":"unsupported_finite_sequence"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        if type(payload) is dict and payload.get("action")=="check_stats":
            if set(payload)!={"action","stats"}:return 2
            from app.assistance.descriptive_stats import parse_stats,solve_stats,StatsError
            try:
                result={"status":"checked","checked":solve_stats(parse_stats(payload["stats"]))}
            except StatsError:
                result={"status":"unsupported","reason":"unsupported_descriptive_stats"}
            msg=json.dumps(result,separators=(",",":"),ensure_ascii=True,allow_nan=False).encode("ascii")
            if len(msg)>MAX_OUTPUT:msg=b'{"status":"unsupported","reason":"LIMIT_OUTPUT"}'
            sys.stdout.buffer.write(msg);sys.stdout.buffer.flush()
            return 0
        required={"text","operation","variables","domain","plot_cap","plot_literal"}
        if type(payload) is not dict or not required<=set(payload)<=required|{"action","units","evaluation_point","choice"}:
            return 2
        action=payload.pop("action","prepare")
        units=payload.pop("units",[])
        choice=payload.pop("choice",None)
        if (action not in ("prepare","check","plot","recheck_calculation","recheck_graph") or not isinstance(units,list) or len(units)>3 or
            action in ("plot","recheck_graph") and choice not in ("residual","two_curves") or action not in ("plot","recheck_graph") and choice is not None):
            return 2
        try:
            problem=prepare_exact(**payload)
            if action=="prepare":
                result={"status":"prepared","prepared":construct(problem)}
            elif action=="recheck_calculation":
                from app.assistance.recheck import independent_calculation, RECHECK_VERSION
                from app.assistance.checker import CHECKER_VERSION
                review=independent_calculation(problem,units)
                if review["verdict"]=="confirmed":
                    review["checked"]={**{k:v for k,v in review["checked"].items() if k!="status"},
                      "original":problem.original,"operation":problem.operation,"variables":list(problem.variables),
                      "domain":problem.domain,"evaluation_point":problem.evaluation_point,"units":units,
                      "grammar_version":GRAMMAR_VERSION,"engine_version":ENGINE_VERSION,"checker_version":CHECKER_VERSION}
                result={"status":"recheck_complete","version":RECHECK_VERSION,"review":review}
            elif action in ("plot","recheck_graph"):
                from app.assistance.checker import check, CHECKER_VERSION
                from app.assistance.plot import build_plot, PLOT_VERSION
                checked=None if problem.operation=="create_graph" else check(problem,units=units)
                proposal=build_plot(problem,choice=choice,units=units,checked=checked)
                if action=="recheck_graph":
                    from app.assistance.recheck import independent_graph, RECHECK_VERSION
                    from app.assistance.plot import PlotError
                    try:independent_graph(problem,proposal)
                    except PlotError as error:
                        reason=error.args[0]
                        proposal={"status":"no_suitable_graph","reason":reason if reason in ("unsupported_domain","unsupported_family","resource_limit","precision_loss") else "conflicting_checks"}
                    except (ExactInputError,ValueError,KeyError,OverflowError):
                        proposal={"status":"no_suitable_graph","reason":"conflicting_checks"}
                result={"status":"plot_complete","prepared":{"original":problem.original,"operation":problem.operation,
                    "variables":list(problem.variables),"domain":problem.domain,"evaluation_point":problem.evaluation_point,
                    "units":units,"grammar_version":GRAMMAR_VERSION,"engine_version":ENGINE_VERSION,
                    "checker_version":CHECKER_VERSION,"plot_version":PLOT_VERSION,"choice":choice,
                    **({"recheck_version":RECHECK_VERSION} if action=="recheck_graph" else {})},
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
