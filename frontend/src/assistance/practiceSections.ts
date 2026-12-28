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
  },
  {
    "id": "thompson-1914-chain",
    "title": "Calculus Made Easy",
    "author": "Silvanus P. Thompson (1851–1916)",
    "edition": "Second edition, enlarged (1914)",
    "section": "Chapter IX, Introducing a Useful Dodge, p. 67",
    "source_url": "https://www.gutenberg.org/files/33283/33283-src/33283-src.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/33283",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "sines, and cosines, and exponentials",
    "rule": "dy/dx = (dy/du)*(du/dx)",
    "concept": "Chain rule for composite functions",
    "family": "derivative",
    "tiers": [
      "Challenge"
    ],
    "recipe": "composite_chain",
    "content_sha256": "27eac5ced125ac6b0d9e1e4f70f6c21c5d33ef48b18fb0da3cd4d89fa9ffb6bd"
  },
  {
    "id": "wentworth-1904-linear",
    "title": "The First Steps in Algebra",
    "author": "G. A. Wentworth (1835–1906)",
    "edition": "Ginn & Company, 1904 printing (1894 copyright)",
    "rights_url": "https://www.gutenberg.org/ebooks/36670",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "family": "linear",
    "section": "Chapter II, Simple Equations, §§49–54, pp. 25–28",
    "source_url": "https://www.gutenberg.org/files/36670/36670-pdf.pdf#page=33",
    "excerpt": "provided its sign is changed",
    "rule": "ax+c = bx+d => (a-b)x = d-c",
    "concept": "Linear equations and transposition",
    "tiers": [
      "Easy",
      "Standard"
    ],
    "recipe": "linear_transposition",
    "content_sha256": "9442e835deb6ea17a48091d394f3833b39501e08c7e637d94c35a181cfeb0d6c"
  },
  {
    "id": "wentworth-1904-fractions",
    "title": "The First Steps in Algebra",
    "author": "G. A. Wentworth (1835–1906)",
    "edition": "Ginn & Company, 1904 printing (1894 copyright)",
    "rights_url": "https://www.gutenberg.org/ebooks/36670",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "family": "linear",
    "section": "Chapter X, Fractional Equations, §139, pp. 136–137",
    "source_url": "https://www.gutenberg.org/files/36670/36670-pdf.pdf#page=144",
    "excerpt": "Multiply each term by the L. C. M. of the denominators.",
    "rule": "A = B => m*A = m*B, m != 0",
    "concept": "Linear equations with fractional coefficients",
    "tiers": [
      "Challenge"
    ],
    "recipe": "linear_fraction_clearing",
    "content_sha256": "c47decf1966aa9ef402c3fa68813cee5154a02cfe3439448f77e146709fa0a86"
  },
  {
    "id": "thompson-1914-critical",
    "title": "Calculus Made Easy",
    "author": "Silvanus P. Thompson (1851–1916)",
    "edition": "Second edition, enlarged (1914)",
    "section": "Chapter XI, Maxima and Minima, pp. 93–99 (stationary condition and classification)",
    "source_url": "https://www.gutenberg.org/files/33283/33283-src/33283-src.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/33283",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "dy/dx=0",
    "rule": "f'(x)=0; classify by exact adjacent derivative signs",
    "concept": "Critical points and local extrema",
    "family": "critical",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "polynomial_stationary",
    "content_sha256": "ac5217b7952d8131b4705b9716c601dd1f12172e9768a77937f552a0a8e11e34"
  },
  {
    "id": "wentworth-1904-systems",
    "title": "The First Steps in Algebra",
    "author": "G. A. Wentworth (1835–1906)",
    "edition": "Ginn & Company, 1904 printing (1894 copyright)",
    "section": "Chapter XI, Simultaneous Equations of the First Degree, §§151–156, pp. 162–164",
    "source_url": "https://www.gutenberg.org/files/36670/36670-pdf.pdf#page=170",
    "rights_url": "https://www.gutenberg.org/ebooks/36670",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "This process is called Elimination.",
    "rule": "A*x=b; combine equations to eliminate an unknown",
    "concept": "Simultaneous linear systems and elimination",
    "family": "system",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "linear_elimination",
    "content_sha256": "a00e5d2b4dacd6e9d0e28b93f0d0c223cca8c40e747f435edddf46947b78d77a"
  },
  {
    "id": "demorgan-1899-polynomial-integrals",
    "title": "Elementary Illustrations of the Differential and Integral Calculus",
    "author": "Augustus De Morgan (1806–1871)",
    "edition": "New reprint edition, Open Court, 1899",
    "section": "Connexion of the Integral with the Differential Calculus and Nature of Integration, pp. 142–145",
    "source_url": "https://www.gutenberg.org/files/39041/39041-pdf.pdf#page=154",
    "rights_url": "https://www.gutenberg.org/ebooks/39041",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "excerpt": "if C be a constant",
    "rule": "P'(x)=p(x); integral_a^b p(x)dx=P(b)-P(a); indefinite P(x)+C",
    "concept": "Polynomial antiderivatives and the fundamental theorem",
    "family": "integral",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "polynomial_integral_theorem",
    "content_sha256": "03aa2e504779176a5b6a414dfe60f57be16be95a91943d3e24cc96f52ec20cb0"
  },
  {
    "id": "demorgan-1858-counting",
    "title": "Elements of Arithmetic",
    "author": "Augustus De Morgan (1806–1871)",
    "edition": "Walton & Maberly, 1858 printing (Seventeenth Thousand)",
    "section": "Book I, Section IX, On Permutations and Combinations, §§204–211, pp. 118–123",
    "source_url": "https://www.gutenberg.org/files/68662/68662-h/68662-h.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/68662",
    "excerpt": "Each of these combinations may be written in several different orders",
    "rule": "P(n,k)=n!/(n-k)!; C(n,k)=P(n,k)/k!; multiset=n!/(g1!*...*gm!)",
    "concept": "Ordered selections, combinations and repeated-group arrangements",
    "family": "counting",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "finite_counting",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "content_sha256": "dc61ffd84f4e86108ba181eead7b5400523f830f9cc6ec8692bc72b30bd86340"
  },
  {
    "id": "jevons-1883-finite-probability",
    "title": "The Principles of Science: A Treatise on Logic and Scientific Method",
    "author": "William Stanley Jevons (1835–1882)",
    "edition": "Macmillan, 1883 stereotyped edition",
    "section": "Book II, Chapter X, Fundamental Principles and Rules for the Calculation of Probabilities, pp. 200–205",
    "source_url": "https://www.gutenberg.org/files/74864/74864-h/74864-h.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/74864",
    "excerpt": "as far as is known, are equally probable",
    "rule": "P(event)=favourable labelled outcomes / total equally likely labelled outcomes",
    "concept": "Finite equally likely sample spaces and exact probability",
    "family": "probability",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "finite_probability",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "content_sha256": "0f96a046fd0415c5190e52165e3d0e1fd9f5f1313924b405a764ea8cae266cb6"
  },
  {
    "id": "demorgan-1858-number-theory",
    "title": "Elements of Arithmetic",
    "author": "Augustus De Morgan (1806–1871)",
    "edition": "Walton & Maberly, 1858 printing (Seventeenth Thousand)",
    "section": "Book I, Section IV, §§92–103, pp. 46–50; Appendix IX, Propositions 4–6, pp. 195–197",
    "source_url": "https://www.gutenberg.org/files/68662/68662-h/68662-h.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/68662",
    "excerpt": "Divide the greater of the two by the less.",
    "rule": "gcd(a,b)=gcd(b,a mod b); gcd(a,b)*lcm(a,b)=a*b; x=q*m+r, 0<=r<m; r[k+1]=(r[k]*a) mod m",
    "concept": "Divisibility, GCD and LCM, integer remainders and modular power cycles",
    "family": "number-theory",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "number_theory",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-27",
    "content_sha256": "efc76d17c7248ef28d454bc6018f2f8530d4de3e44d4dc633bffaf3cd8aaf031"
  },
  {
    "id": "yule-1911-descriptive-statistics",
    "title": "An Introduction to the Theory of Statistics",
    "author": "George Udny Yule (1871–1951)",
    "edition": "C. Griffin, limited, first edition, 1911 (University of Michigan scan)",
    "section": "Averages pp. 106–132; Measures of Dispersion pp. 133–156 (p. 134); modern sample divisor extension",
    "source_url": "https://books.google.com/books?id=hwwYAAAAMAAJ",
    "rights_url": "https://ndl.iitkgp.ac.in/ch_document/internet_archive/ia_books/anintroductiont01yulegoog",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "the arithmetic mean of the squares of all deviations",
    "rule": "mean=sum(x)/n; median=middle order statistic(s); range=max(x)-min(x); variance=sum((x-mean)^2)/n or /(n-1) for stated sample",
    "concept": "Descriptive statistics: arithmetic mean, median, range and exact population/sample variance",
    "family": "descriptive-statistics",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "descriptive_statistics",
    "content_sha256": "c5d9e3d188dd860253ce2f8eef5e85bd5bb7d88eba3f6f6340129c2c8301c255"
  },
  {
    "id": "wentworth-1904-finite-sequences",
    "title": "The First Steps in Algebra",
    "author": "G. A. Wentworth (1835–1906)",
    "edition": "Ginn & Company, Boston, 1904 printing (copyright 1894)",
    "section": "Ch. XIII, §§165–171, pp. 189–194; Ch. XIV, §§173–178, pp. 197–200; explicit zero/constant multiplier extension",
    "source_url": "https://www.gutenberg.org/files/36670/36670-pdf.pdf",
    "rights_url": "https://www.gutenberg.org/ebooks/36670",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "the common ratio",
    "rule": "AP: t_n=a+(n-1)d; S_n=n(a+t_n)/2; GP: t_1=a; t_n=a*q^(n-1) for n>1; S_n=a(1-q^n)/(1-q) for q!=1; S_n=n*a for q=1",
    "concept": "Finite arithmetic/geometric sequence terms and sums",
    "family": "finite-sequences",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "finite_sequences",
    "content_sha256": "7db87e17f6f6d63a892ee737bcb19e2732ed83d3e98e725ef78a92ed8fdad622"
  },
  {
    "id": "whitehead-1911-finite-limits",
    "title": "An Introduction to Mathematics",
    "author": "Alfred North Whitehead (1861–1947)",
    "edition": "Williams & Norgate / Henry Holt, original 1911 edition",
    "section": "Chapter XV, The Differential Calculus, pp. 189–191",
    "source_url": "https://www.gutenberg.org/files/41568/41568-pdf.pdf#page=194",
    "rights_url": "https://www.gutenberg.org/ebooks/41568",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "that limit is equal to its value at a",
    "rule": "lim polynomial=P(a); cancel a verified x-a factor away from a; continuity iff left=right=f(a)",
    "concept": "Finite-point limits and continuity",
    "family": "finite-limits",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "finite_point_limits",
    "content_sha256": "9fc3511042addf0ca8fdc67451416e4a590f4ad697950d4e613f4302040f7df7"
  },
  {
    "id": "whitehead-1911-tangent-lines",
    "title": "An Introduction to Mathematics",
    "author": "Alfred North Whitehead (1861–1947)",
    "edition": "Williams & Norgate / Henry Holt, original 1911 edition",
    "section": "Chapter XV, The Differential Calculus, pp. 183–184",
    "source_url": "https://www.gutenberg.org/files/41568/41568-pdf.pdf#page=187",
    "rights_url": "https://www.gutenberg.org/ebooks/41568",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "the slope of the tangent at any point",
    "rule": "m=f'(a); tangent y-f(a)=m*(x-a); normal y-f(a)=(-1/m)*(x-a) if m!=0 else x=a",
    "concept": "Derivative as tangent slope; original applications to tangent and perpendicular normal lines",
    "family": "tangent-lines",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "polynomial_tangent_normal",
    "content_sha256": "b9eef41720b5de4a9a6b99af9da031bf6989463242ce8cdcf796b7f89dae5391"
  },
  {
    "id": "hardy-1921-geometric-area",
    "title": "A Course of Pure Mathematics",
    "author": "G. H. Hardy (1877–1947)",
    "edition": "Cambridge University Press, historical third edition (1921)",
    "section": "Chapter VI, Derivatives and Integrals, pp. 304–306",
    "source_url": "https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=322",
    "rights_url": "https://www.gutenberg.org/ebooks/38769",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "when every part is counted positive",
    "rule": "Split [a,b] at interior roots of f-g; total area = sum over strips of abs(integral of f-g)",
    "concept": "Geometric area over a finite interval without signed cancellation",
    "family": "polynomial-area",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "polynomial_geometric_area",
    "content_sha256": "541becbf76afc5153a654fb9fd17e0026ee46a062dc250c0100231535d21c526"
  },
  {
    "id": "hardy-1921-geometric-series",
    "title": "A Course of Pure Mathematics",
    "author": "G. H. Hardy (1877–1947)",
    "edition": "Cambridge University Press, historical third edition (1921)",
    "section": "Chapter IV, § 88, pp. 188–189",
    "source_url": "https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=204",
    "rights_url": "https://www.gutenberg.org/ebooks/38769",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "is convergent if and only if",
    "rule": "For a!=0, sum of a*r^n for n>=0 is a/(1-r) if abs(r)<1 and otherwise diverges",
    "concept": "Finite geometric partial sum and the exact real infinite-series boundary",
    "family": "infinite-series",
    "tiers": [
      "Easy",
      "Standard"
    ],
    "recipe": "infinite_geometric",
    "content_sha256": "151f27c81cd941033b732056853da63e9cb412a0aa911cdf8b8dd0a01a86496f"
  },
  {
    "id": "hardy-1921-p-series",
    "title": "A Course of Pure Mathematics",
    "author": "G. H. Hardy (1877–1947)",
    "edition": "Cambridge University Press, historical third edition (1921)",
    "section": "Chapter VIII, §§ 174–175, pp. 393–396",
    "source_url": "https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=411",
    "rights_url": "https://www.gutenberg.org/ebooks/38769",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "where s is any rational number",
    "rule": "For sum of 1/n^p starting at n=1, convergence iff p>1 by the integral and term tests",
    "concept": "Rational exponent and the p-series convergence boundary",
    "family": "infinite-series",
    "tiers": [
      "Challenge"
    ],
    "recipe": "infinite_p_series",
    "content_sha256": "a89f9f016b4dde49d28e887aefb796ef039e468297753932a8ad211e8a2bf6f2"
  },
  {
    "id": "love-1911-surface-partials",
    "title": "Infinitesimal Calculus, Encyclopædia Britannica",
    "author": "A. E. H. Love (1863–1940)",
    "edition": "Encyclopædia Britannica, historical 11th edition (1911)",
    "section": "Differential Calculus, §§ 39–44, pp. 546–547",
    "source_url": "https://www.gutenberg.org/files/40009/40009-h/40009-h.htm",
    "rights_url": "https://www.gutenberg.org/ebooks/40009",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "we regard y as constant",
    "rule": "At (a,b), compute x and y partials holding the other variable fixed; tangent plane z=f(a,b)+fx(a,b)*(x-a)+fy(a,b)*(y-b)",
    "concept": "Partial differentiation with the other coordinate held constant and the tangent plane",
    "family": "quadratic-surfaces",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "quadratic_surface_partials",
    "content_sha256": "89d90fdd42ff60506e8b9fb26d8414369a9039ae3233e8a7da0aab2b2f9b98a0"
  },
  {
    "id": "blackburn-1871-exact-unit-circle",
    "title": "Elements of Plane Trigonometry",
    "author": "Hugh Blackburn (1823–1909)",
    "edition": "Macmillan and Co., original 1871 edition",
    "section": "Chapter V, Circular Functions, pp. 28–33",
    "source_url": "https://www.gutenberg.org/files/32973/32973-pdf.pdf#page=34",
    "rights_url": "https://www.gutenberg.org/ebooks/32973",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "measured in the positive direction",
    "rule": "Reduce real angles by full turns; exact sine, cosine and tangent use circular coordinates and quadrant signs",
    "concept": "Circular trigonometric ratios, signs, special angles and one-turn inverse questions",
    "family": "unit-circle",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "exact_unit_circle",
    "content_sha256": "dac1a85b03929ce37f578f341960c45170ad3f3820de59dbc8ab798970756ac6"
  },
  {
    "id": "hardy-1921-order-and-division",
    "title": "A Course of Pure Mathematics",
    "author": "G. H. Hardy (1877–1947)",
    "edition": "Cambridge University Press, historical third edition (1921)",
    "section": "Chapter I, §§ 9–11, pp. 17–21, order and signed division",
    "source_url": "https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=36",
    "rights_url": "https://www.gutenberg.org/ebooks/38769",
    "rights": "Public domain in the USA; original historical edition",
    "reviewed": "2026-12-28",
    "excerpt": "the reciprocal of a negative number",
    "rule": "Subtract matching terms, reverse the order when dividing by a negative, then intersect the solution intervals",
    "concept": "Real order, signed arithmetic and intervals solving affine inequalities",
    "family": "linear-inequalities",
    "tiers": [
      "Easy",
      "Standard",
      "Challenge"
    ],
    "recipe": "linear_real_inequalities",
    "content_sha256": "7c07d0e83f31a9565f3c722c662d97e6f3b47d0feec54a48801054472d7dfe36"
  }
] as const
export const practiceSectionRevision="c25147171d3d219d2eb3f6465b1ba6e9fdb0d26e4afbb0981ba2e697c81b33a3"
export type PracticeSection=typeof practiceSections[number]
export const sectionById=(id:string):PracticeSection|undefined=>practiceSections.find(section=>section.id===id)
