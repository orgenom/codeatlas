/* Generated from schema/atlas/v0.2/atlas.schema.json by `npm run gen`. Do not edit. */

export type $Schema = string | null;
export type AtlasVersion = string;
export type Title = string;
export type Description = string | null;
/**
 * ISO 8601 timestamp.
 */
export type GeneratedAt = string | null;
export type Name = string;
export type Version = string | null;
export type Model = string | null;
export type Profile = string | null;
export type Pack = string;
export type Version1 = string | null;
export type Extensions = PackUse[];
export type Id = string;
export type Kind = "git" | "dir";
export type Name1 = string | null;
/**
 * Public home of the source, if any.
 */
export type Url = string | null;
/**
 * Commit that every line range in the atlas is pinned to.
 */
export type Revision = string | null;
/**
 * Link template using {url}, {revision}, {path}, {start} and {end}.
 */
export type UrlTemplate = string | null;
/**
 * Globs left out of coverage: build output, dependencies, caches.
 */
export type Ignore = string[];
/**
 * Deepest entity kind the explorer went to in this source.
 */
export type Depth = string | null;
/**
 * setup, build, test, run, lint, deploy or another verb.
 */
export type Does = string;
/**
 * Exactly what to type.
 */
export type Cmd = string;
/**
 * Folder to run it in, relative to the source root.
 */
export type Cwd = string | null;
/**
 * Budget: 120 characters.
 */
export type CommandNote = string | null;
/**
 * How to set up, build, test and run it.
 */
export type Commands = Command[];
/**
 * Tools it needs, with versions: `python>=3.11`.
 */
export type Needs = string[];
/**
 * docs, design, runbook, dashboard, board, chat, repo, or a pack's own kind.
 */
export type Kind1 = string;
export type Url1 = string;
/**
 * Budget: 40 characters.
 */
export type Label = string | null;
export type Links = Link[];
export type Sources = Source[];
/**
 * @minItems 1
 */
export type Entities = [Entity, ...Entity[]];
export type Id1 = string;
export type Kind2 = string;
/**
 * The label. Budget: 40 characters.
 */
export type Name2 = string;
/**
 * One sentence saying what this is. Budget: 160 characters.
 */
export type Summary = string | null;
/**
 * What the note answers: why, how, when, rule, risk...
 */
export type Aspect = string;
/**
 * One statement. Budget: 240 characters.
 */
export type Text = string;
/**
 * Id of an entry in the atlas's `sources` list.
 */
export type Source1 = string;
/**
 * POSIX path relative to the source root. A file, a directory or a glob.
 */
export type Path = string;
/**
 * Inclusive 1-based line range. Only valid for a single file.
 */
export type Lines = [unknown, unknown] | null;
/**
 * What this reference shows.
 */
export type Note1 = string | null;
/**
 * Where this was read. A note without evidence counts as inferred.
 */
export type Evidence = SourceRef[];
export type Notes = Note[];
/**
 * Containment. Gives exactly one tree.
 */
export type Parent = string | null;
export type Origin = "authored" | "generated" | "vendored" | "external";
/**
 * Language, runtime, frameworks.
 */
export type Tech = string[];
export type Tags = string[];
export type Source2 = SourceRef[];
export type Shape = string | null;
/**
 * Field path to read, for example `metrics.loc`, `tech.0`, `kind`, `origin`.
 */
export type Bind = string;
export type Scale = "linear" | "log" | "sqrt" | "categorical";
/**
 * Output range. Two numbers, or a list of colours.
 */
export type Range = (number | string)[] | null;
/**
 * Input domain. Omit to let the viewer compute it across matched things.
 */
export type Domain = (number | string)[] | null;
export type Shape1 = string | null;
/**
 * How this entity's children sit.
 */
export type Arrangement = ("grid" | "ring" | "row" | "layers" | "free") | null;
/**
 * Computed structural archetype (overridden by `arrangement`).
 */
export type Archetype = ("flow" | "block" | "bands" | "strip" | "grid") | null;
/**
 * Position among siblings.
 */
export type Order = number | null;
/**
 * Pinned row count for wrapped flow or strip containers.
 */
export type Rows = number | null;
/**
 * Drives prominence and what is hidden first.
 */
export type Importance = number | null;
/**
 * Entities this should sit close to.
 */
export type Near = string[];
/**
 * Relative path or URL of a complete child atlas.
 */
export type Href = string;
/**
 * What has these states: 'an order', 'a connection'.
 */
export type Of = string;
/**
 * @minItems 2
 */
export type States = [State, State, ...State[]];
/**
 * Unique within this lifecycle.
 */
export type Id2 = string;
/**
 * The label. Budget: 40 characters.
 */
export type Name3 = string;
/**
 * What being in this state means.
 */
export type Summary1 = string | null;
/**
 * Where the thing starts.
 */
export type Initial = boolean;
/**
 * Nothing leaves this state.
 */
export type Final = boolean;
export type Notes1 = Note[];
export type From = string;
export type To = string;
/**
 * What causes the move. Budget: 120 characters.
 */
export type Trigger = string;
/**
 * A condition that must also hold.
 */
export type Guard = string | null;
export type Notes2 = Note[];
export type Evidence1 = SourceRef[];
export type Transitions = Transition[];
/**
 * `service.name` of the process this thing runs as. Usually on a repository or deployable.
 */
export type Service = string | null;
/**
 * HTTP routes it serves, as `METHOD /path/{param}`, or `/path` for any method.
 */
export type Routes = string[];
/**
 * Logger names or prefixes, such as `app.routes.games` or `MyApp.Games.*`.
 */
export type Loggers = string[];
/**
 * Fully qualified function names or prefixes, as in `code.function.name` and stack frames.
 */
export type Functions = string[];
/**
 * Span names it produces, such as `games.fetch_*`.
 */
export type Spans = string[];
/**
 * Hosts an outside service answers on, as globs such as `api.stripe.com` or `*.openai.com`. A client call whose `server.address` (or URL) matches lands here.
 */
export type Hosts = string[];
export type Team = string;
/**
 * Fraction of the entity's files this team owns. 1 for all of it.
 */
export type Share = number;
export type Origin1 = "codeowners" | "team-file" | "proposed";
/**
 * Written by codeatlas from CODEOWNERS and the team file. Not for hand edits.
 */
export type Owners = Ownership[];
export type Links1 = Link[];
/**
 * experimental, production or deprecated. Leave out if unsure.
 */
export type Stage = ("experimental" | "production" | "deprecated") | null;
/**
 * Needed only if a flow step refers to it.
 */
export type Id3 = string | null;
export type Kind3 = string;
export type From1 = string;
export type To1 = string;
/**
 * Budget: 40 characters.
 */
export type Label1 = string | null;
export type Summary2 = string | null;
export type Notes3 = Note[];
export type Directed = boolean;
export type Weight = number | null;
export type Tags1 = string[];
export type Evidence2 = SourceRef[];
export type Relationships = Relationship[];
export type Id4 = string;
export type Kind4 = string;
export type Name4 = string;
export type Summary3 = string | null;
export type Notes4 = Note[];
export type Members = string[];
/**
 * A containing group, not an entity.
 */
export type Parent1 = string | null;
/**
 * Position among sibling groups. What an exploded view sorts by.
 */
export type Order1 = number | null;
export type Tags2 = string[];
export type Links2 = Link[];
export type Groups = Group[];
export type Id5 = string;
export type Name5 = string;
/**
 * What sets the flow off. The 'when'.
 */
export type Trigger1 = string;
export type Summary4 = string | null;
/**
 * @minItems 1
 */
export type Steps = [Step, ...Step[]];
/**
 * The entity this step happens in.
 */
export type At = string;
/**
 * Id of the relationship the step arrives by.
 */
export type Via = string | null;
/**
 * The one line shown during playback. Budget: 120 characters.
 */
export type Caption = string;
/**
 * Why the journey comes here next: the reason for this hop, shown while playback travels to the step ('to ask the daemon to start recording'). Budget: 120.
 */
export type Why = string | null;
/**
 * When this step happens, if not always.
 */
export type Condition = string | null;
/**
 * What moves in this step: 'the new to-do', 'a signed token'. Budget: 40.
 */
export type Carries = string | null;
/**
 * What this place is asked for, as the thing wanted: 'the product list', 'the card charged'. Playback shows it as a question at the part. A step with neither `asks` nor `gives` only passes the work along and is played thin and fast. Budget: 40.
 */
export type Asks = string | null;
/**
 * What this place gives back or leaves done: 'every product', 'transaction id', 'saved for 60 minutes'. Playback shows it as the answer. Budget: 40.
 */
export type Gives = string | null;
/**
 * The entity whose state changes. Defaults to the entity the step is at.
 */
export type Of1 = string | null;
/**
 * Id of a state in that entity's `lifecycle`.
 */
export type To2 = string;
export type Notes5 = Note[];
export type Evidence3 = SourceRef[];
/**
 * The flow this one branches off.
 */
export type Flow1 = string;
/**
 * The last step (from 1) the two flows share.
 */
export type After = number;
/**
 * The condition for taking this branch. Budget: 120.
 */
export type When = string;
/**
 * The flow this one runs back into.
 */
export type Flow2 = string;
/**
 * The step (from 1) of that flow where it carries on.
 */
export type At1 = number;
export type Tags3 = string[];
export type Flows = Flow[];
export type Id6 = string;
export type Name6 = string;
/**
 * Who lives through it: 'a player', 'a developer'.
 */
export type Actor = string;
export type Summary5 = string | null;
/**
 * @minItems 1
 */
export type Beats = [
  FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat,
  ...(FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat)[]
];
/**
 * One line saying what this beat means in the story. Budget: 120 characters.
 */
export type Caption1 = string | null;
export type Notes6 = Note[];
export type Kind5 = "flow";
/**
 * Id of an entry in the atlas's `flows` list.
 */
export type Flow3 = string;
/**
 * What happens. Budget: 120 characters.
 */
export type Caption2 = string;
export type Notes7 = Note[];
export type Kind6 = "moment";
/**
 * The entity it happens at or in front of, if any.
 */
export type At2 = string | null;
/**
 * One line saying what this beat means in the story. Budget: 120 characters.
 */
export type Caption3 = string | null;
export type Notes8 = Note[];
export type Kind7 = "repeat";
/**
 * What one pass is: 'once per game', 'every hour'.
 */
export type Label2 = string;
/**
 * A typical number of passes, for playback. Leave out when it is open-ended.
 */
export type Times = number | null;
/**
 * @minItems 1
 */
export type Beats1 = [
  FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat,
  ...(FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat)[]
];
/**
 * One line saying what this beat means in the story. Budget: 120 characters.
 */
export type Caption4 = string | null;
export type Notes9 = Note[];
export type Kind8 = "choice";
/**
 * @minItems 2
 */
export type Branches = [Branch, Branch, ...Branch[]];
/**
 * The condition for taking this branch.
 */
export type When1 = string;
/**
 * One line saying what this beat means in the story. Budget: 120 characters.
 */
export type Caption5 = string | null;
export type Notes10 = Note[];
export type Kind9 = "together";
/**
 * @minItems 2
 */
export type Tracks = [Track, Track, ...Track[]];
/**
 * Who or what runs this track.
 */
export type Label3 = string | null;
/**
 * @minItems 1
 */
export type Beats3 = [
  FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat,
  ...(FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat)[]
];
/**
 * What to notice. Budget: 120 characters.
 */
export type Caption6 = string;
export type Notes11 = Note[];
export type Kind10 = "stop";
/**
 * The entity or group to look at.
 */
export type At3 = string;
/**
 * What to do here. Budget: 120 characters.
 */
export type Caption7 = string;
export type Notes12 = Note[];
export type Kind11 = "edit";
/**
 * The entity to change.
 */
export type At4 = string | null;
/**
 * The home a new file goes in.
 */
export type Home = string | null;
/**
 * The file to change or create; may use the home's {words}.
 */
export type Path1 = string | null;
/**
 * May be empty: 'otherwise nothing more happens'.
 */
export type Beats2 = (
  FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat
)[];
export type Tags4 = string[];
export type Stories = Story[];
export type Id7 = string;
/**
 * The rule in one sentence. Budget: 160 characters.
 */
export type Text1 = string;
/**
 * This entity and everything inside it.
 */
export type Entity1 = string | null;
/**
 * Members of this group.
 */
export type Group1 = string | null;
export type Kind12 = string | null;
export type Tag = string | null;
/**
 * Relationship kinds it covers. Empty means every kind.
 */
export type Kinds = string[];
/**
 * This relationship, by its id.
 */
export type Relationship1 = string | null;
/**
 * Why the rule allows it. Budget: 240 characters.
 */
export type Why1 = string;
/**
 * Where the exception is stated or shown.
 */
export type Evidence4 = SourceRef[];
/**
 * Links the rule allows on purpose. `codeatlas health` does not report them.
 */
export type Except = Allowance[];
/**
 * Where the rule is written: a doc, a lint config.
 */
export type Evidence5 = SourceRef[];
export type Notes13 = Note[];
export type Constraints = Constraint[];
export type Id8 = string;
/**
 * Budget: 40 characters.
 */
export type Name7 = string;
/**
 * Budget: 160 characters.
 */
export type Summary6 = string | null;
/**
 * Where to ask: a chat channel, a mailing list, an on-call alias. Shown on every answer that names this team.
 */
export type Contact = string | null;
/**
 * CODEOWNERS owners this team stands for, such as `@org/audio`.
 */
export type Handles = string[];
export type Links3 = Link[];
export type Teams = Team1[];
export type Origin2 = "codeowners" | "team-file" | "proposed";
/**
 * The source whose files `path` matches.
 */
export type Source3 = string | null;
/**
 * A CODEOWNERS-style pattern.
 */
export type Path2 = string | null;
/**
 * This entity and everything inside it.
 */
export type Entity2 = string | null;
export type Group2 = string | null;
export type Tag1 = string | null;
export type Teams1 = string[];
/**
 * The file the rule was read from.
 */
export type File = string | null;
export type Line = number | null;
/**
 * The ownership rules that were read, in the order read.
 */
export type OwnerRules = OwnerRule[];
export type Id9 = string;
/**
 * What lives here, in plain words: 'sound effect'. Budget: 40.
 */
export type For = string;
/**
 * Other words people use for it: 'sfx', 'sound'.
 */
export type Aliases = string[];
/**
 * The source the patterns are in.
 */
export type Source4 = string | null;
/**
 * Folder pattern, such as `assets/audio/sfx/{area}/`.
 */
export type Where = string;
/**
 * File name pattern, such as `sfx_{area}_{thing}_{nn}.ogg`.
 */
export type Name8 = string | null;
/**
 * File extensions without the dot: `ogg`, `wav`.
 */
export type Formats = string[];
/**
 * Largest allowed file, in KB.
 */
export type MaxKb = number | null;
/**
 * Why it lives here, or what to watch for. Budget: 160.
 */
export type Summary7 = string | null;
/**
 * A file that follows it well.
 */
export type Example = string | null;
/**
 * A file to copy to start a new one.
 */
export type Template = string | null;
/**
 * The guide that walks through adding one.
 */
export type Recipe = string | null;
/**
 * The team to ask about it.
 */
export type Owner = string | null;
export type Links4 = Link[];
export type Status = "proposed" | "agreed" | "read";
/**
 * Written by codeatlas: the deepest entity holding the folder.
 */
export type Entity3 = string | null;
/**
 * Files in the home's folder with one of its formats.
 */
export type Files = number;
/**
 * Of those, how many match the folder, name and limits.
 */
export type Follow = number;
/**
 * Paths that break it, at most 50, worst first.
 */
export type Outliers = string[];
/**
 * Where each kind of thing goes.
 */
export type Homes = Home1[];
/**
 * The word as people say it. Budget: 40.
 */
export type Term1 = string;
/**
 * One sentence. Budget: 200.
 */
export type Means = string;
export type Aliases1 = string[];
/**
 * Entity or group ids it names.
 */
export type Maps = string[];
export type Status1 = "proposed" | "agreed" | "read";
/**
 * The team's words.
 */
export type Terms = Term[];
export type Id10 = string;
/**
 * As shown in the picker. Budget: 40.
 */
export type Name9 = string | null;
/**
 * A lens to start from.
 */
export type From2 = string | null;
/**
 * Who it is for. Budget: 120.
 */
export type Summary8 = string | null;
/**
 * `plain` labels things by the glossary's terms where it can.
 */
export type Labels = ("code" | "plain") | null;
/**
 * Layers to switch on.
 */
export type Show = string[] | null;
/**
 * Layers to switch off.
 */
export type Hide = string[] | null;
/**
 * The facet that colours the map.
 */
export type Colour = string | null;
/**
 * Ignored since 0.5.0: a viewpoint never changes sizes. Kept so older atlases load.
 */
export type Height = string | null;
/**
 * A filter in the viewer's grammar.
 */
export type Filter = string | null;
/**
 * How many levels to open.
 */
export type Depth1 = number | null;
/**
 * Kinds drawn at full strength.
 */
export type Bright = string[] | null;
/**
 * Kinds drawn quieter.
 */
export type Dim = string[] | null;
/**
 * Filters, in the viewer's grammar, for things always named; any one matching is enough.
 */
export type Names = string[] | null;
/**
 * Group kinds whose boundaries are drawn, such as `process`.
 */
export type Bounds = string[] | null;
/**
 * Said when nothing in the map answers this viewpoint, such as 'This map has no datastores.'
 */
export type Empty = string | null;
/**
 * A guide to offer on first open.
 */
export type Start = string | null;
/**
 * One-click questions for this role, in the Ask grammar.
 */
export type Questions = string[] | null;
/**
 * Panel sections to show first, in order.
 */
export type Panels = string[] | null;
/**
 * The team's own lenses, added to the packs' ones.
 */
export type Lenses = Lens[];
export type Id11 = string;
export type Kind13 = "tour" | "recipe";
/**
 * Budget: 60 characters.
 */
export type Name10 = string;
/**
 * Budget: 160 characters.
 */
export type Summary9 = string | null;
/**
 * Lens ids this guide is offered in.
 */
export type For1 = string[];
/**
 * @minItems 1
 */
export type Beats4 = [
  FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat,
  ...(FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat | StopBeat | EditBeat)[]
];
export type Status2 = "proposed" | "agreed" | "read";
/**
 * Where it came from: a `.tours` file, git history, a person.
 */
export type Origin3 = string | null;
/**
 * Tours and recipes.
 */
export type Guides = Guide[];
export type Id12 = string;
/**
 * Budget: 120.
 */
export type Title1 = string;
/**
 * As the record says: proposed, accepted, superseded...
 */
export type Status3 = string | null;
/**
 * ISO 8601 date, as the record says.
 */
export type Date = string | null;
export type Source5 = string | null;
/**
 * The record's path in its source.
 */
export type File1 = string | null;
/**
 * Entity or group ids this decision shaped.
 */
export type Affects = string[];
export type SupersededBy = string | null;
export type Origin4 = "proposed" | "agreed" | "read";
export type Decisions = Decision[];
export type Label4 = string;
export type Unit = string | null;
export type Description1 = string | null;
/**
 * Which way is good. The viewer colours the bad end warm. Absent: neither.
 */
export type Better = ("low" | "high") | null;
/**
 * What sort of number it is, for formatting.
 */
export type Kind14 = ("count" | "ratio" | "duration" | "date") | null;
/**
 * Where the number comes from: `code`, `git`, `runtime`, `derived` or a tool.
 */
export type Source6 = string | null;
/**
 * Work the value out from other metrics, for example `churn * log2(complexity + 2)`. Operators + - * / and log10, log2, ln, sqrt, abs, min, max.
 */
export type Formula = string | null;
export type AppliesTo = "entities" | "relationships" | "groups";
export type Kind15 = string | string[] | null;
export type Origin5 = string | string[] | null;
export type Tags5 = string | string[] | null;
export type Tech1 = string | string[] | null;
/**
 * Entity is a member of the group.
 */
export type Group3 = string | string[] | null;
/**
 * Entity has a reference into it.
 */
export type Source7 = string | string[] | null;
export type Styles = StyleRule[];
/**
 * Name in the viewer's layout registry.
 */
export type Strategy = string | null;
/**
 * Makes a layout reproducible.
 */
export type Seed = number | null;
/**
 * Stored board target aspect from the band guard, carried across re-runs.
 */
export type Aspect1 = number | null;
/**
 * Deprecated since 0.2.0 and ignored: the viewer's explode opens one more level per notch. Was: what an exploded view separates (`layer`, `tier` or a group kind).
 */
export type By = string;
export type Name11 = string | null;

/**
 * A versioned description of one or more codebases, ready for a viewer to render.
 */
export interface CodeAtlasAtlas {
  $schema?: $Schema;
  atlas_version: AtlasVersion;
  meta: Meta;
  extensions?: Extensions;
  sources?: Sources;
  entities: Entities;
  relationships?: Relationships;
  groups?: Groups;
  flows?: Flows;
  stories?: Stories;
  constraints?: Constraints;
  teams?: Teams;
  owner_rules?: OwnerRules;
  homes?: Homes;
  terms?: Terms;
  lenses?: Lenses;
  guides?: Guides;
  decisions?: Decisions;
  metric_defs?: MetricDefs;
  styles?: Styles;
  layout?: AtlasLayout | null;
  theme?: Theme | null;
  /**
   * This interface was referenced by `CodeAtlasAtlas`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Meta {
  title: Title;
  description?: Description;
  generated_at?: GeneratedAt;
  generator?: Generator | null;
  /**
   * This interface was referenced by `Meta`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Generator {
  name: Name;
  version?: Version;
  model?: Model;
  profile?: Profile;
  /**
   * This interface was referenced by `Generator`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface PackUse {
  pack: Pack;
  version?: Version1;
  /**
   * This interface was referenced by `PackUse`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * One root of code, usually a repository.
 *
 * Absolute local paths never appear here. Tools take a local mapping at
 * launch instead (``--root <id>=<path>``), which keeps atlases portable.
 */
export interface Source {
  id: Id;
  kind?: Kind;
  name?: Name1;
  url?: Url;
  revision?: Revision;
  url_template?: UrlTemplate;
  ignore?: Ignore;
  depth?: Depth;
  commands?: Commands;
  needs?: Needs;
  links?: Links;
  /**
   * This interface was referenced by `Source`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * One command a person runs to work on a source: the run-it card.
 */
export interface Command {
  does: Does;
  cmd: Cmd;
  cwd?: Cwd;
  note?: CommandNote;
  /**
   * This interface was referenced by `Command`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A way out of the map: docs, a design file, a runbook, a dashboard, a board, a chat.
 */
export interface Link {
  kind: Kind1;
  url: Url1;
  label?: Label;
  /**
   * This interface was referenced by `Link`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Entity {
  id: Id1;
  kind: Kind2;
  name: Name2;
  summary?: Summary;
  notes?: Notes;
  parent?: Parent;
  origin?: Origin;
  tech?: Tech;
  tags?: Tags;
  metrics?: Metrics;
  attrs?: Attrs;
  source?: Source2;
  visual?: Visual | null;
  layout?: EntityLayout | null;
  child_atlas?: ChildAtlas | null;
  /**
   * The states of the thing this entity looks after.
   */
  lifecycle?: Lifecycle | null;
  /**
   * How the running system names this, so live data can be placed.
   */
  runtime?: RuntimeHints | null;
  owners?: Owners;
  links?: Links1;
  stage?: Stage;
  /**
   * This interface was referenced by `Entity`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * One short, typed explanation attached to one thing in the scene.
 */
export interface Note {
  aspect: Aspect;
  text: Text;
  evidence?: Evidence;
  /**
   * This interface was referenced by `Note`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A pointer back into the code: the evidence for a claim.
 */
export interface SourceRef {
  source: Source1;
  path: Path;
  lines?: Lines;
  note?: Note1;
  /**
   * This interface was referenced by `SourceRef`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Metrics {
  [k: string]: number;
}
export interface Attrs {
  [k: string]: unknown;
}
/**
 * How one thing looks. Every field is optional and merges over earlier layers.
 */
export interface Visual {
  shape?: Shape;
  params?: Params;
  /**
   * Enclosure drawn when an entity with children is opened. Entities only.
   */
  expanded?: ShapeUse | null;
  /**
   * This interface was referenced by `Visual`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Params {
  [k: string]: boolean | number | string | Binding;
}
/**
 * A param value computed from a fact about the thing it styles.
 */
export interface Binding {
  bind: Bind;
  scale?: Scale;
  range?: Range;
  domain?: Domain;
  /**
   * This interface was referenced by `Binding`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A shape name with its params.
 */
export interface ShapeUse {
  shape?: Shape1;
  params?: Params1;
  /**
   * This interface was referenced by `ShapeUse`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Params1 {
  [k: string]: boolean | number | string | Binding;
}
/**
 * Per-entity layout hints.
 */
export interface EntityLayout {
  arrangement?: Arrangement;
  archetype?: Archetype;
  order?: Order;
  rows?: Rows;
  importance?: Importance;
  near?: Near;
  /**
   * This interface was referenced by `EntityLayout`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface ChildAtlas {
  href: Href;
  /**
   * This interface was referenced by `ChildAtlas`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A small state machine for the thing an entity looks after.
 */
export interface Lifecycle {
  of: Of;
  states: States;
  transitions?: Transitions;
  /**
   * This interface was referenced by `Lifecycle`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface State {
  id: Id2;
  name: Name3;
  summary?: Summary1;
  initial?: Initial;
  final?: Final;
  notes?: Notes1;
  /**
   * This interface was referenced by `State`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Transition {
  from: From;
  to: To;
  trigger: Trigger;
  guard?: Guard;
  notes?: Notes2;
  evidence?: Evidence1;
  /**
   * This interface was referenced by `Transition`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Names this thing goes by at runtime. Every list is matched as globs (`*`, `?`).
 */
export interface RuntimeHints {
  service?: Service;
  routes?: Routes;
  loggers?: Loggers;
  functions?: Functions;
  spans?: Spans;
  attributes?: Attributes;
  hosts?: Hosts;
  /**
   * This interface was referenced by `RuntimeHints`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Any other attribute to match, name to glob, such as `messaging.destination.name`.
 */
export interface Attributes {
  [k: string]: string;
}
/**
 * Which team looks after an entity, and how much of it.
 */
export interface Ownership {
  team: Team;
  share: Share;
  origin: Origin1;
  /**
   * This interface was referenced by `Ownership`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Relationship {
  id?: Id3;
  kind: Kind3;
  from: From1;
  to: To1;
  label?: Label1;
  summary?: Summary2;
  notes?: Notes3;
  directed?: Directed;
  weight?: Weight;
  tags?: Tags1;
  metrics?: Metrics1;
  attrs?: Attrs1;
  evidence?: Evidence2;
  visual?: Visual | null;
  /**
   * This interface was referenced by `Relationship`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Metrics1 {
  [k: string]: number;
}
export interface Attrs1 {
  [k: string]: unknown;
}
export interface Group {
  id: Id4;
  kind: Kind4;
  name: Name4;
  summary?: Summary3;
  notes?: Notes4;
  members?: Members;
  parent?: Parent1;
  order?: Order1;
  tags?: Tags2;
  metrics?: Metrics2;
  attrs?: Attrs2;
  visual?: Visual | null;
  links?: Links2;
  /**
   * This interface was referenced by `Group`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Metrics2 {
  [k: string]: number;
}
export interface Attrs2 {
  [k: string]: unknown;
}
/**
 * A named scenario: a trigger, then ordered steps across the structure.
 */
export interface Flow {
  id: Id5;
  name: Name5;
  trigger: Trigger1;
  summary?: Summary4;
  steps: Steps;
  /**
   * Set when this flow is a branch of another flow.
   */
  forks?: Fork | null;
  /**
   * Set when this flow ends by running back into another.
   */
  rejoins?: Rejoin | null;
  tags?: Tags3;
  /**
   * This interface was referenced by `Flow`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Step {
  at: At;
  via?: Via;
  caption: Caption;
  why?: Why;
  condition?: Condition;
  carries?: Carries;
  asks?: Asks;
  gives?: Gives;
  /**
   * The lifecycle state this step leaves something in.
   */
  state?: StateChange | null;
  notes?: Notes5;
  evidence?: Evidence3;
  /**
   * This interface was referenced by `Step`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * The state a step leaves something in. Ties a flow to a lifecycle.
 */
export interface StateChange {
  of?: Of1;
  to: To2;
  /**
   * This interface was referenced by `StateChange`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Says a flow is the same journey as another one up to a step, then takes a different turn.
 */
export interface Fork {
  flow: Flow1;
  after: After;
  when: When;
  /**
   * This interface was referenced by `Fork`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Where a branch comes back to the flow it left.
 */
export interface Rejoin {
  flow: Flow2;
  at: At1;
  /**
   * This interface was referenced by `Rejoin`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * An end-to-end scenario: who does what, and every flow that sets off, in order.
 */
export interface Story {
  id: Id6;
  name: Name6;
  actor: Actor;
  summary?: Summary5;
  beats: Beats;
  tags?: Tags4;
  /**
   * This interface was referenced by `Story`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Play one flow from its first step to its last.
 */
export interface FlowBeat {
  caption?: Caption1;
  notes?: Notes6;
  kind?: Kind5;
  flow: Flow3;
  /**
   * This interface was referenced by `FlowBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Something that happens outside the code: a person waits, plays, reads, decides.
 */
export interface MomentBeat {
  caption: Caption2;
  notes?: Notes7;
  kind?: Kind6;
  at?: At2;
  /**
   * This interface was referenced by `MomentBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * The beats inside happen again and again.
 */
export interface RepeatBeat {
  caption?: Caption3;
  notes?: Notes8;
  kind?: Kind7;
  label: Label2;
  times?: Times;
  beats: Beats1;
  /**
   * This interface was referenced by `RepeatBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * The story forks on a condition and rejoins. Exactly one branch is taken.
 */
export interface ChoiceBeat {
  caption?: Caption4;
  notes?: Notes9;
  kind?: Kind8;
  branches: Branches;
  /**
   * This interface was referenced by `ChoiceBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Branch {
  when: When1;
  beats?: Beats2;
  /**
   * This interface was referenced by `Branch`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Several things happen at the same time. Every track runs.
 */
export interface TogetherBeat {
  caption?: Caption5;
  notes?: Notes10;
  kind?: Kind9;
  tracks: Tracks;
  /**
   * This interface was referenced by `TogetherBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Track {
  label?: Label3;
  beats: Beats3;
  /**
   * This interface was referenced by `Track`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A tour stop: look here, this is what it is. Guides use it; stories may too.
 */
export interface StopBeat {
  caption: Caption6;
  notes?: Notes11;
  kind?: Kind10;
  at: At3;
  /**
   * The lines to read, anchored by a quote so it survives edits.
   */
  show?: SourceRef | null;
  /**
   * This interface was referenced by `StopBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A recipe step: change this place. Points at a home, an entity, or both.
 */
export interface EditBeat {
  caption: Caption7;
  notes?: Notes12;
  kind?: Kind11;
  at?: At4;
  home?: Home;
  path?: Path1;
  /**
   * An existing example to copy from.
   */
  show?: SourceRef | null;
  /**
   * This interface was referenced by `EditBeat`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Constraint {
  id: Id7;
  text: Text1;
  forbid_from: Selector;
  forbid_to: Selector1;
  kinds?: Kinds;
  except?: Except;
  evidence?: Evidence5;
  notes?: Notes13;
  /**
   * This interface was referenced by `Constraint`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Picks entities. Fields combine with AND. An entity also matches through any ancestor.
 */
export interface Selector {
  entity?: Entity1;
  group?: Group1;
  kind?: Kind12;
  tag?: Tag;
  /**
   * This interface was referenced by `Selector`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   *
   * This interface was referenced by `Selector1`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   *
   * This interface was referenced by `Selector2`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Picks entities. Fields combine with AND. An entity also matches through any ancestor.
 */
export interface Selector1 {
  entity?: Entity1;
  group?: Group1;
  kind?: Kind12;
  tag?: Tag;
  /**
   * This interface was referenced by `Selector`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   *
   * This interface was referenced by `Selector1`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   *
   * This interface was referenced by `Selector2`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Links a rule allows on purpose. Fields combine with AND; give at least one of
 * ``relationship``, ``from`` and ``to``, and always ``why``.
 */
export interface Allowance {
  relationship?: Relationship1;
  /**
   * Links from something matching this...
   */
  from?: Selector2 | null;
  /**
   * ...to something matching this.
   */
  to?: Selector2 | null;
  why: Why1;
  evidence?: Evidence4;
  /**
   * This interface was referenced by `Allowance`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Picks entities. Fields combine with AND. An entity also matches through any ancestor.
 */
export interface Selector2 {
  entity?: Entity1;
  group?: Group1;
  kind?: Kind12;
  tag?: Tag;
  /**
   * This interface was referenced by `Selector`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   *
   * This interface was referenced by `Selector1`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   *
   * This interface was referenced by `Selector2`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A group of people who look after part of the code. Never one person's metrics.
 */
export interface Team1 {
  id: Id8;
  name: Name7;
  summary?: Summary6;
  contact?: Contact;
  handles?: Handles;
  links?: Links3;
  /**
   * This interface was referenced by `Team1`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * One rule that was read: a CODEOWNERS line or a team file entry.
 *
 * A rule picks files with ``path`` (CODEOWNERS pattern rules) or picks entities with
 * ``entity``, ``group`` or ``tag``. An empty ``teams`` list means "nobody", as a CODEOWNERS
 * line with no owners does.
 */
export interface OwnerRule {
  origin: Origin2;
  source?: Source3;
  path?: Path2;
  entity?: Entity2;
  group?: Group2;
  tag?: Tag1;
  teams?: Teams1;
  file?: File;
  line?: Line;
  /**
   * This interface was referenced by `OwnerRule`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Where one kind of thing lives, so anyone can put a new one in the right place.
 *
 * ``where`` and ``name`` are patterns: ``{word}`` stands for one folder or one part of a
 * name, ``{nn}`` (any run of n's) for digits, and ``*`` and ``**`` work as in globs.
 */
export interface Home1 {
  id: Id9;
  for: For;
  aliases?: Aliases;
  source?: Source4;
  where: Where;
  name?: Name8;
  formats?: Formats;
  limits?: HomeLimits | null;
  summary?: Summary7;
  example?: Example;
  template?: Template;
  recipe?: Recipe;
  owner?: Owner;
  links?: Links4;
  status?: Status;
  entity?: Entity3;
  /**
   * Written by codeatlas.
   */
  health?: HomeHealth | null;
  /**
   * This interface was referenced by `Home1`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface HomeLimits {
  max_kb?: MaxKb;
  /**
   * This interface was referenced by `HomeLimits`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * How well the files already there follow the home. Written by codeatlas.
 */
export interface HomeHealth {
  files: Files;
  follow: Follow;
  outliers?: Outliers;
  why?: Why2;
  /**
   * This interface was referenced by `HomeHealth`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * For each outlier: folder, name, format or size.
 */
export interface Why2 {
  [k: string]: string;
}
/**
 * A word the team uses, what it means, and the parts of the map it points at.
 */
export interface Term {
  term: Term1;
  means: Means;
  aliases?: Aliases1;
  maps?: Maps;
  status?: Status1;
  /**
   * This interface was referenced by `Term`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A viewpoint: one question asked of the same map.
 *
 * It carries its colour, emphasis, names and questions.
 *
 * Packs ship seven viewpoints. A team's lenses add to them or change them; ``from``
 * starts a lens from another one, and only the fields given replace that lens's values.
 * A viewpoint may change colour, which links are bright or quiet, which things are always
 * named, layers, boundaries and the opening view; never a shape, a position, a size or a
 * link's pattern, so switching viewpoint never moves anything.
 */
export interface Lens {
  id: Id10;
  name?: Name9;
  from?: From2;
  summary?: Summary8;
  labels?: Labels;
  show?: Show;
  hide?: Hide;
  colour?: Colour;
  height?: Height;
  filter?: Filter;
  depth?: Depth1;
  /**
   * Link kinds drawn bright or quiet.
   */
  links?: LensLinks | null;
  names?: Names;
  bounds?: Bounds;
  empty?: Empty;
  start?: Start;
  questions?: Questions;
  panels?: Panels;
  /**
   * This interface was referenced by `Lens`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Which relationship kinds a viewpoint draws at full strength and which it quiets.
 *
 * A viewpoint changes how strongly a link is drawn, never its pattern or route.
 */
export interface LensLinks {
  bright?: Bright;
  dim?: Dim;
  /**
   * This interface was referenced by `LensLinks`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * A tour that explains the layout, or a recipe that walks through adding something.
 *
 * Guides play in the same dock as stories, so there is one guided feature. A tour is a
 * tutorial (look here, then here); a recipe is a how-to (to add a sound, edit these places).
 */
export interface Guide {
  id: Id11;
  kind: Kind13;
  name: Name10;
  summary?: Summary9;
  for?: For1;
  beats: Beats4;
  status?: Status2;
  origin?: Origin3;
  /**
   * This interface was referenced by `Guide`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * An architecture decision record, pinned to the parts it shaped.
 */
export interface Decision {
  id: Id12;
  title: Title1;
  status?: Status3;
  date?: Date;
  source?: Source5;
  file?: File1;
  affects?: Affects;
  superseded_by?: SupersededBy;
  origin?: Origin4;
  /**
   * This interface was referenced by `Decision`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface MetricDefs {
  [k: string]: MetricDef;
}
/**
 * Display metadata for a metric, so the viewer can show it as a gauge.
 */
export interface MetricDef {
  label: Label4;
  unit?: Unit;
  description?: Description1;
  better?: Better;
  kind?: Kind14;
  source?: Source6;
  formula?: Formula;
  /**
   * This interface was referenced by `MetricDef`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * An atlas-level rule mapping facts to looks. Rules apply in order, later wins.
 */
export interface StyleRule {
  applies_to?: AppliesTo;
  match?: Match;
  visual: Visual;
  /**
   * This interface was referenced by `StyleRule`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Which things a style rule applies to. Fields combine with AND.
 *
 * A list inside one field means any of its values. An empty match selects everything.
 */
export interface Match {
  kind?: Kind15;
  origin?: Origin5;
  tags?: Tags5;
  tech?: Tech1;
  group?: Group3;
  source?: Source7;
  /**
   * This interface was referenced by `Match`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Scene-level layout hints. The viewer owns layout, so there are no coordinates.
 */
export interface AtlasLayout {
  strategy?: Strategy;
  seed?: Seed;
  aspect?: Aspect1;
  /**
   * @deprecated
   * Deprecated since 0.2.0 and ignored. Validators report it as W103.
   */
  explode?: Explode | null;
  /**
   * This interface was referenced by `AtlasLayout`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Deprecated since format 0.2.0. Still accepted, but no viewer reads it.
 */
export interface Explode {
  by?: By;
  /**
   * This interface was referenced by `Explode`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
export interface Theme {
  name?: Name11;
  tokens?: Tokens;
  /**
   * This interface was referenced by `Theme`'s JSON-Schema definition
   * via the `patternProperty` "^x-".
   */
  [k: string]: unknown;
}
/**
 * Overrides for theme colour tokens, as hex values.
 */
export interface Tokens {
  [k: string]: string;
}
