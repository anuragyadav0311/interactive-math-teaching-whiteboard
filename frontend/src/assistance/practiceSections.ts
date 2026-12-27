// Generated from backend/app/assistance/practice_sections.json; verify with backend corpus tests.
export const practiceSections=[
  {
    "id": "thompson-1914-power",
    "title": "Calculus Made Easy",
    "author": "Silvanus P. Thompson (1851–1916)",
    "edition": "Second edition, enlarged (1914)",
    "section": "Chapter IV, Simplest Cases, p. 24",
    "source_url": "https://www.gutenberg.org/files/33283/33283-src/33283-src.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/33283",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "multiply by the power and reduce the power by one",
    "rule": "d(x^n)/dx = n*x^(n-1)",
    "concept": "Power rule",
    "family": "derivative",
    "tiers": [
      "Easy"
    ],
    "recipe": "positive_integer_powers",
    "content_sha256": "168fed38cbf8240b67910ad850b8e27de90fd247991cac584dd2854a2f591da8"
  },
  {
    "id": "thompson-1914-sum",
    "title": "Calculus Made Easy",
    "author": "Silvanus P. Thompson (1851–1916)",
    "edition": "Second edition, enlarged (1914)",
    "section": "Chapter VI, Sums, Differences, Products and Quotients, p. 35",
    "source_url": "https://www.gutenberg.org/files/33283/33283-src/33283-src.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/33283",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "You differentiate each function separately and add the results.",
    "rule": "d(u+v)/dx = du/dx + dv/dx",
    "concept": "Sum rule for two polynomial terms",
    "family": "derivative",
    "tiers": [
      "Standard"
    ],
    "recipe": "polynomial_sums",
    "content_sha256": "3b45c7a2da655ad3819e4f509ee50367aa94463ed6d89bb414c3fa49d6dddcd5"
  },
  {
    "id": "dickson-1922-quadratic",
    "title": "First Course in the Theory of Equations",
    "author": "Leonard E. Dickson (1874–1954)",
    "edition": "Original 1922 edition",
    "section": "Chapter II, §12 Quadratic Equation, pp. 13–14",
    "source_url": "https://www.gutenberg.org/files/29785/29785-pdf.pdf#page=23",
    "rights_url": "https://www.gutenberg.org/ebooks/29785",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "If Δ = 0, the roots (2) are evidently equal",
    "rule": "(2ax+b)^2 = Δ; Δ = b^2-4ac",
    "concept": "Quadratic roots and discriminants",
    "family": "quadratic",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "quadratic_root_classes",
    "content_sha256": "a1491825ef1e9badbe847c6fd1f5dddeac6cf61fae2caecd90de46faaf393b88"
  }
] as const
export const practiceSectionRevision="a2bc978885ec3c9a58eb1c606e0ceca1de98d40ef60eaeba25fc93e5506b58f9"
export type PracticeSection=typeof practiceSections[number]
export const sectionById=(id:string):PracticeSection|undefined=>practiceSections.find(section=>section.id===id)
