// Default taxonomy for the relevance gate (see docs/SELECTION.md).
// This text is seeded into KV under TAXONOMY_KEY on first run and can be edited
// from Telegram afterwards; it is NOT read from env vars (those need a redeploy).

export const TAXONOMY_KEY = "config:topics";

/**
 * Section role determines how a match contributes:
 *  - anchor       : unambiguous RF/EM term — satisfies the "must have a specific
 *                   anchor" rule on its own
 *  - weak_anchor  : meaningful but used in other fields too (SAR, FEM, "guided wave",
 *                   "metamaterial", "beamforming"). Only counts when an RF context
 *                   term is also present.
 *  - context      : the RF words that legitimise a weak anchor
 *  - conditional  : never sufficient alone; only adds score once an anchor matched
 *  - hard_title   : if present in the title, reject immediately
 *  - soft_abstract: penalty when present in the abstract
 *  - titles       : if the title contains this string, reject immediately
 *  - keyword      : [include.keywords], the owner's own keywords. Always searched
 *                   first, and a match in the title or abstract is enough to deliver
 *                   the paper (exclusions still apply).
 *  - search       : [search.*], extra terms used only to FIND papers. A match adds
 *                   nothing to the score, so broad words (e.g. "antenna") can widen
 *                   the search without loosening the filter.
 */
export type SectionRole =
  | "anchor"
  | "weak_anchor"
  | "context"
  | "conditional"
  | "hard_title"
  | "soft_abstract"
  | "titles"
  | "keyword"
  | "search";

export function roleForSection(section: string): SectionRole {
  const name = section.toLowerCase();
  if (name === "include.keywords") return "keyword";
  if (name.startsWith("search.")) return "search";
  if (name.startsWith("exclude.hard")) return "hard_title";
  if (name.startsWith("exclude.soft")) return "soft_abstract";
  if (name.startsWith("exclude.title")) return "titles";
  if (name.startsWith("context.")) return "context";
  if (name.endsWith("weak_anchor")) return "weak_anchor";
  if (name.endsWith("conditional")) return "conditional";
  return "anchor";
}

/** Ordered list of sections — order controls display order in /topics. */
export const SECTION_ORDER = [
  "include.keywords",
  "include.radar_core",
  "include.rf_microwave",
  "include.antennas",
  "include.electromagnetics",
  "include.weak_anchor",
  "include.conditional",
  "context.rf",
  "search.extra",
  "exclude.hard_title",
  "exclude.soft_abstract",
  "exclude.titles",
];

export const DEFAULT_TAXONOMY = `# RF paper relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
# Edit from Telegram: /add <section> <term>, /remove <section> <term>
#
# include.keywords      YOUR keywords: always searched; one match in title/abstract delivers
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   ML / 5G / generic methods; never enough on its own
# context.rf            the RF words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text
# search.extra          extra words used only to find papers (no effect on the filter)

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.radar_core]
radar
fmcw
pulse-doppler
doppler radar
mmwave radar
millimeter wave radar
terahertz radar
mimo radar
sar
isar
synthetic aperture radar
inverse synthetic aperture radar
automotive radar
radar signal processing
radar detection
radar tracking
radar imaging
radar cross section
radar sensor
passive radar
cognitive radar
polarimetric radar
quantum radar
gmti
stap
cfar
doa estimation
direction of arrival
micro-doppler
range-doppler
clutter suppression
isac
jcas
integrated sensing and communication
joint communication and sensing
rf sensing
microwave imaging
thz imaging
rf localization

[include.rf_microwave]
rf engineering
microwave engineering
millimeter wave technology
terahertz technology
rf front end
microwave circuit
mmic
rfic
rf integrated circuit
low noise amplifier
power amplifier
microwave mixer
rf oscillator
frequency synthesizer
microwave filter
waveguide component
rf transceiver

[include.antennas]
antenna design
antenna array
leaky wave antenna
reflectarray
transmitarray
antenna measurement
mimo antenna

[include.electromagnetics]
electromagnetic scattering
electromagnetic diffraction
electromagnetic theory
wave propagation
computational electromagnetics
fdtd
inverse scattering
electromagnetic simulation
frequency selective surface
electromagnetic band gap
electromagnetic absorber
reconfigurable intelligent surface

[include.weak_anchor]
phased array
beamforming
beam steering
beam forming
metamaterial
metasurface
metasurface antenna
reconfigurable antenna
rcs
fem
method of moments
guided wave
waveguide

[include.conditional]
5g
6g
machine learning
deep learning
artificial intelligence
neural network
biomedical radar
wireless channel
wireless propagation
compressed sensing

[context.rf]
rf
microwave
mm wave
millimeter
millimeter wave
terahertz
ghz
thz
electromagnetic
antenna
radar
waveguide
mmic
mimo
transceiver
circuit
propagation

[search.extra]
# Extra words used only to find papers; a match alone does not make a paper relevant.
microwave
antenna
terahertz
thz
mixer
lna

[exclude.hard_title]
radar chart
radar plot
radar diagram
social radar
radar trial
search and rescue
specific absorption rate

[exclude.soft_abstract]
# Empty by default. Weather radar, ground penetrating radar and radar astronomy are
# real RF/EM sensing topics for this reader, so they are not penalised implicitly.
# "acoustic"/"ultrasonic" are deliberately NOT here either: SAW (surface acoustic wave)
# filters are legitimate RF components.
# To opt in: /add exclude.soft_abstract weather radar

[exclude.titles]
# Title fragments that must always be rejected, regardless of score. Example:
# A Survey of Radar Chart Visualization in Business
`;
/**
 * Plain-words guide put at the top of every /export file. Lines start with "#",
 * so importing the file back ignores it.
 */
export const EXPORT_GUIDE_MARKER = "# ===== HOW TO EDIT THIS FILE =====";
export const EXPORT_GUIDE = `${EXPORT_GUIDE_MARKER}
# 1. Put each keyword or phrase on its own line, under a [section] header.
# 2. The easiest place for your interests is [include.keywords]:
#    every word there is searched on every run, and a paper that mentions it
#    in the title or abstract is sent to you.
# 3. Other [include.*] sections: specific topics; a match makes a paper relevant.
#    [include.weak_anchor]: words that also mean other things; they only count
#    together with a word from a [context.*] section.
#    [include.conditional]: general words (e.g. "deep learning"); never enough alone.
# 4. To keep papers OUT: [exclude.hard_title] (word in the title = rejected),
#    [exclude.titles] (title fragment = rejected), [exclude.soft_abstract]
#    (word in the abstract lowers the score).
# 5. [search.extra]: extra words only used to find papers.
# 6. Lines starting with # are notes and are ignored. Capital letters don't matter.
# 7. Save the file as .txt and send it back to the bot. You'll get a summary of
#    what changed, and the new list is used from the next scan.
# ==================================
`;
