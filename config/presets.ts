// Field presets: a ready-made taxonomy plus the arXiv categories that suit it.
// Picked from Telegram during onboarding or with /settings. Choosing a preset
// replaces the stored taxonomy; after that it can be edited like any other.

import { DEFAULT_TAXONOMY } from "./taxonomy";
import { ARXIV_CATEGORIES } from "./keywords";

export type PresetId = "rf" | "ml" | "biomedical" | "blank";
/** "custom" = a taxonomy the owner imported themselves. */
export type FieldId = PresetId | "custom";

export interface CategoryPolicy {
  /** arXiv primary categories that belong to the field. */
  priority: string[];
  /** Neighbouring categories: allowed, but cannot reach strong_accept without a core hit. */
  conditional: string[];
}

export interface Preset {
  id: PresetId;
  name: string;
  description: string;
  text: string;
  /** arXiv categories OR-ed into the arXiv query (empty = keyword-only search). */
  arxivCategories: string[];
  /** arXiv category gate used by the relevance scorer (null = no category gate). */
  categoryPolicy: CategoryPolicy | null;
}

export const RF_CATEGORY_POLICY: CategoryPolicy = {
  priority: ["eess.sp", "eess.iv", "cs.it"],
  conditional: [
    "cs.lg",
    "cs.ai",
    "physics.app-ph",
    "physics.optics",
    "physics.comp-ph",
    "math.na",
    "eess.sy",
    "physics.ins-det",
    "physics.acc-ph",
  ],
};

const ML_TAXONOMY = `# Machine learning relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
#
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   application areas; never enough on their own
# context.ml            the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.ml_core]
machine learning
deep learning
neural network
deep neural network
reinforcement learning
representation learning
self-supervised learning
contrastive learning
large language model
llm
diffusion model
generative model
graph neural network
federated learning
meta-learning
few-shot learning
transfer learning
domain adaptation
continual learning
variational autoencoder
generative adversarial network
knowledge distillation
in-context learning
vision transformer
foundation model

[include.ml_methods]
stochastic gradient descent
gradient descent
backpropagation
attention mechanism
mixture of experts
fine-tuning
instruction tuning
reinforcement learning from human feedback
policy gradient
q-learning
bayesian optimization
gaussian process
kernel method
support vector machine
random forest
gradient boosting
dimensionality reduction
hyperparameter optimization
neural architecture search
model compression
quantization aware training
pruning neural network

[include.ml_theory]
generalization bound
pac learning
sample complexity
statistical learning theory
neural tangent kernel
implicit regularization
optimization landscape
convergence analysis of sgd
double descent
scaling law

[include.weak_anchor]
transformer
embedding
pretraining
classification
regression
clustering
benchmark
dataset
optimization
inference
agent
alignment

[include.conditional]
computer vision
natural language processing
speech recognition
robotics
recommender system
time series forecasting
medical imaging
autonomous driving
drug discovery
anomaly detection

[context.ml]
learning
learned
neural
network
model
training
trained
supervised
unsupervised
gradient
loss function
deep
language model

[exclude.hard_title]
power transformer
distribution transformer
erratum
corrigendum
retraction

[exclude.soft_abstract]
# Empty by default.

[exclude.titles]
# Title fragments that must always be rejected, regardless of score.
`;

const BIOMEDICAL_TAXONOMY = `# Biomedical engineering relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
#
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   methods; never enough on their own
# context.bio           the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.biomed_core]
biomedical engineering
biomedical signal
biomedical imaging
medical imaging
medical device
biosensor
wearable sensor
physiological signal
electrocardiogram
ecg
electroencephalography
eeg
electromyography
emg
photoplethysmography
ppg
magnetic resonance imaging
mri
computed tomography
ultrasound imaging
positron emission tomography
optical coherence tomography
brain-computer interface
neural interface
prosthesis
implantable device

[include.biomed_applications]
tissue engineering
biomaterial
drug delivery
medical image segmentation
computer-aided diagnosis
digital pathology
radiology
cardiac imaging
neuroimaging
rehabilitation engineering
surgical robot
point-of-care diagnostics
lab-on-a-chip
microfluidic device
blood pressure estimation
heart rate monitoring
sleep staging
seizure detection
glucose monitoring
cancer detection

[include.weak_anchor]
segmentation
sensor
imaging
implant
monitoring
diagnosis
detection
signal processing
wearable
tissue

[include.conditional]
machine learning
deep learning
neural network
artificial intelligence
convolutional neural network
transformer
federated learning
explainable ai

[context.bio]
patient
clinical
medical
biomedical
physiological
health
disease
tissue
cell
brain
heart
cardiac
blood
hospital
in vivo
in vitro

[exclude.hard_title]
erratum
corrigendum
retraction
study protocol

[exclude.soft_abstract]
# Empty by default.

[exclude.titles]
# Title fragments that must always be rejected, regardless of score.
`;

export const BLANK_TAXONOMY = `# Paper Sift relevance taxonomy (blank)
# No topics yet. Pick a preset with /settings, or fill this file in and send it
# back to the bot as a .txt (/export gives you the current file).
#
# Lines starting with # are comments. Section headers are in [brackets];
# one term per line.
#
# include.keywords      YOUR keywords: always searched; one match in title/abstract delivers
# include.<name>        specific anchors (a match makes the paper relevant on its own).
#                       A section whose name ends in _core also earns a bonus.
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   generic methods; never enough on their own
# context.<name>        the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# The simplest start: list your keywords here, one per line, e.g.
#   graph neural network
#   protein folding
# A paper that mentions one of them in its title or abstract is delivered.

[include.core]

[include.weak_anchor]

[include.conditional]

[context.field]

[search.extra]
# Extra words used only to find papers; a match alone does not make a paper relevant.

[exclude.hard_title]

[exclude.soft_abstract]

[exclude.titles]
`;

export const PRESETS: Record<PresetId, Preset> = {
  rf: {
    id: "rf",
    name: "RF / microwave / radar",
    description: "Radar, antennas, RF circuits and electromagnetics",
    text: DEFAULT_TAXONOMY,
    arxivCategories: ARXIV_CATEGORIES,
    categoryPolicy: RF_CATEGORY_POLICY,
  },
  ml: {
    id: "ml",
    name: "Machine learning",
    description: "Deep learning, LLMs, RL, learning theory",
    text: ML_TAXONOMY,
    arxivCategories: ["cs.LG", "stat.ML"],
    categoryPolicy: {
      priority: ["cs.lg", "stat.ml", "cs.ai", "cs.cv", "cs.cl", "cs.ne"],
      conditional: ["cs.ro", "cs.ir", "eess.sp", "eess.iv", "math.oc", "cs.ma"],
    },
  },
  biomedical: {
    id: "biomedical",
    name: "Biomedical engineering",
    description: "Medical imaging, biosignals, devices, biosensors",
    text: BIOMEDICAL_TAXONOMY,
    arxivCategories: ["physics.med-ph", "q-bio.QM", "q-bio.TO", "eess.IV"],
    categoryPolicy: {
      priority: ["physics.med-ph", "q-bio.qm", "q-bio.to", "q-bio.nc", "q-bio.bm", "eess.iv", "eess.sp"],
      conditional: ["cs.lg", "cs.cv", "cs.ai", "physics.bio-ph", "q-bio.gn", "cs.ro"],
    },
  },
  blank: {
    id: "blank",
    name: "Blank",
    description: "Start empty and import your own topic file",
    text: BLANK_TAXONOMY,
    arxivCategories: [],
    categoryPolicy: null,
  },
};

export const PRESET_IDS: PresetId[] = ["rf", "ml", "biomedical", "blank"];

export function isPresetId(value: string): value is PresetId {
  return (PRESET_IDS as string[]).includes(value);
}

/** Category gate for a field. Unknown/legacy deployments keep the RF behaviour. */
export function categoryPolicyFor(field: FieldId | undefined): CategoryPolicy | null {
  if (!field || field === "rf") return RF_CATEGORY_POLICY;
  if (field === "custom") return null;
  return PRESETS[field].categoryPolicy;
}
