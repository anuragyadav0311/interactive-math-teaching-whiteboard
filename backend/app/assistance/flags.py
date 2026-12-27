"""Independent fail-closed flags. None enables an unimplemented stage."""
from dataclasses import dataclass
import os


@dataclass(frozen=True)
class AssistanceFlags:
    core: bool = False
    hosted: bool = False
    image: bool = False
    ink: bool = False
    practice: bool = False
    exact: bool = False
    checked: bool = False
    plot: bool = False
    recheck: bool = False
    place: bool = False
    tidy: bool = False
    local_companion: bool = False
    hosted_visual: bool = False
    same_host_ollama: bool = False
    word_problem: bool = False


def load_assistance_flags() -> AssistanceFlags:
    def enabled(name):
        return os.getenv("ASSISTANCE_" + name, "").strip().lower() in {"1","on","true","yes"}

    if not enabled("CORE"):
        return AssistanceFlags()
    return AssistanceFlags(True, enabled("HOSTED"), enabled("IMAGE"), enabled("INK"), enabled("PRACTICE"), enabled("EXACT"), enabled("EXACT") and enabled("CHECKED"), enabled("EXACT") and enabled("PLOT"), enabled("EXACT") and enabled("RECHECK"), enabled("EXACT") and enabled("PLACE"), enabled("EXACT") and enabled("INK") and enabled("PLACE") and enabled("TIDY"), enabled("EXACT") and (enabled("IMAGE") or enabled("INK") or enabled("WORD_PROBLEM")) and enabled("LOCAL_COMPANION"), enabled("EXACT") and (enabled("IMAGE") or enabled("INK") or enabled("WORD_PROBLEM")) and enabled("HOSTED") and enabled("HOSTED_VISUAL"), enabled("EXACT") and (enabled("IMAGE") or enabled("INK") or enabled("WORD_PROBLEM")) and enabled("SAME_HOST_OLLAMA"), enabled("EXACT") and enabled("WORD_PROBLEM"))
