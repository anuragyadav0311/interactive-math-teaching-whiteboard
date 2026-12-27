// Generated from backend/app/assistance/practice_curriculum.json; verify in backend corpus tests.
export const curriculumTopics=[
  {
    "id": "linear-equations",
    "branch": "algebra",
    "title": "Linear equations",
    "family": "linear",
    "tiers": {
      "Easy": {
        "section_id": "wentworth-1904-linear",
        "skill": "One-step equations with integers"
      },
      "Standard": {
        "section_id": "wentworth-1904-linear",
        "skill": "Variables on both sides"
      },
      "Challenge": {
        "section_id": "wentworth-1904-fractions",
        "skill": "Fractional coefficients and denominator clearing"
      }
    }
  },
  {
    "id": "quadratic-equations",
    "branch": "algebra",
    "title": "Quadratic equations",
    "family": "quadratic",
    "tiers": {
      "Easy": {
        "section_id": "dickson-1922-quadratic",
        "skill": "Distinct integer roots by factorisation"
      },
      "Standard": {
        "section_id": "dickson-1922-quadratic",
        "skill": "Nonmonic or repeated real roots"
      },
      "Challenge": {
        "section_id": "dickson-1922-quadratic",
        "skill": "Discriminants and all real-root cases"
      }
    }
  },
  {
    "id": "derivatives",
    "branch": "calculus",
    "title": "Derivatives",
    "family": "derivative",
    "tiers": {
      "Easy": {
        "section_id": "thompson-1914-power",
        "skill": "Power rule for a single polynomial term"
      },
      "Standard": {
        "section_id": "thompson-1914-sum",
        "skill": "Polynomial combinations and sum rule"
      },
      "Challenge": {
        "section_id": "thompson-1914-chain",
        "skill": "Supported chain rule with sin, cos or exp"
      }
    }
  },
  {
    "id": "critical-points",
    "branch": "calculus",
    "title": "Critical points",
    "family": "critical",
    "tiers": {
      "Easy": {
        "section_id": "thompson-1914-critical",
        "skill": "Quadratic stationary points"
      },
      "Standard": {
        "section_id": "thompson-1914-critical",
        "skill": "Two cubic extrema"
      },
      "Challenge": {
        "section_id": "thompson-1914-critical",
        "skill": "Repeated, absent or irrational stationary points"
      }
    }
  },
  {
    "id": "polynomial-integrals",
    "branch": "calculus",
    "title": "Polynomial integrals",
    "family": "integral",
    "tiers": {
      "Easy": {
        "section_id": "demorgan-1899-polynomial-integrals",
        "skill": "Indefinite monomials with arbitrary constant"
      },
      "Standard": {
        "section_id": "demorgan-1899-polynomial-integrals",
        "skill": "Definite polynomial combinations"
      },
      "Challenge": {
        "section_id": "demorgan-1899-polynomial-integrals",
        "skill": "Rational polynomials and ordered, reversed or equal bounds"
      }
    }
  },
  {
    "id": "linear-systems",
    "branch": "linear-algebra",
    "title": "Linear systems",
    "family": "system",
    "tiers": {
      "Easy": {
        "section_id": "wentworth-1904-systems",
        "skill": "Unique integer 2×2 systems"
      },
      "Standard": {
        "section_id": "wentworth-1904-systems",
        "skill": "Unique rational 3×3 systems"
      },
      "Challenge": {
        "section_id": "wentworth-1904-systems",
        "skill": "Unique, inconsistent and underdetermined systems"
      }
    }
  }
] as const
export const curriculumRevision="a28d09e054e9c431817de01a94e98c0a1eedda26cf1a58bf408c9e460ae82ff2"
export type CurriculumTopic=typeof curriculumTopics[number]
export const curriculumTopicById=(id:string):CurriculumTopic|undefined=>curriculumTopics.find(topic=>topic.id===id)
