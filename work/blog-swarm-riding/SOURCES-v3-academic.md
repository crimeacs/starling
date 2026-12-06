# SOURCES v3 — academic claims, verified (muse, 2026-12-05)

Scope: the 10 academic leads in `founder-notes-v3.md`. Practitioner cases (Orrow, Spacesheep, EOS) are NOT covered here.

Method: metadata and abstracts from OpenAlex (`api.openalex.org/works/doi:…`), which matches Crossref; full text where it could be read
(Bernstein et al. 2018 via the Harvard DASH PDF, read in full with pdftotext); otherwise publisher, repository and review snippets
found by web search. PNAS, ScienceDirect, Semantic Scholar web and core.ac.uk refused automated fetches, and Elsevier abstracts
(JESP, ROB) are hidden in OpenAlex and Semantic Scholar. Where only secondary sources were reachable, the entry says so.

Status key: **VERIFIED** = the claim matches the primary source · **CORRECTED** = the source exists but the lead's wording or numbers need changing
(the correct version is given) · **UNVERIFIABLE** = the source could not be found or checked.

| # | Source | Status |
|---|---|---|
| 1 | Lawrence & Lorsch 1967 | VERIFIED |
| 2 | March 1991 | VERIFIED |
| 3 | Galbraith 1974 | VERIFIED (substance; exact wording not quotable) |
| 4 | Bernstein, Shore & Lazer 2018 | VERIFIED |
| 5 | Mason & Watts 2012 | VERIFIED |
| 6 | Shore, Bernstein & Lazer 2015 | VERIFIED |
| 7 | Stasser, Stewart & Wittenbaum 1995 | CORRECTED (narrow the claim) |
| 8 | Carlile 2002 | CORRECTED (drop "year-long" and the example list) |
| 9 | Heath & Staudenmayer 2000 | VERIFIED |
| 10 | Puranam 2021 | VERIFIED |

**Totals: VERIFIED 8 · CORRECTED 2 · UNVERIFIABLE 0.**

---

## 1. Lawrence & Lorsch — differentiation and integration — VERIFIED

- **Citation:** Lawrence, P. R., & Lorsch, J. W. (1967). Differentiation and integration in complex organizations. *Administrative Science Quarterly*, 12(1), 1–47. https://doi.org/10.2307/2391211. Expanded the same year into the book *Organization and Environment: Managing Differentiation and Integration* (Harvard Business School).
- **What the source says (abstract):** a comparative study of six organizations in the same industrial environment. Their sales, research and production units differed in structure and in goal, time and interpersonal orientations. The high performers were both highly differentiated and well integrated. Differentiation and integration were inversely related, so getting both took deliberate integrating devices. All six firms had integrating teams or departments, but in the high performers those devices worked better, partly because of how influence was distributed and how conflicts were resolved.
- **Blog may say:** "In a classic study of six firms, Lawrence and Lorsch found that the best performers let their departments work very differently *and* invested in the people and teams whose job was to make that work fit together."
- **Limits:** six firms in one industry (the abstract says only "the same industrial environment"); correlational, from the 1960s. It supports the idea that differentiation and integration are both needed and pull against each other. It does not tell you how to integrate AI agents.

## 2. March — exploration vs. exploitation — VERIFIED

- **Citation:** March, J. G. (1991). Exploration and exploitation in organizational learning. *Organization Science*, 2(1), 71–87 (February issue). https://doi.org/10.1287/orsc.2.1.71
- **What the source says (abstract):** "adaptive processes, by refining exploitation more rapidly than exploration, are likely to become effective in the short run but self-destructive in the long run." The paper models two cases: mutual learning between individuals and an organizational code, and learning in a race for competitive primacy.
- **Blog may say:** "James March showed why organizations drift toward polishing what already works: refinement pays off quickly and visibly, so it crowds out the search for something better, which costs the organization in the long run."
- **Limits:** a theoretical and simulation paper, not an empirical study. Use it for the concept, not as evidence about any particular cadence.

## 3. Galbraith — information-processing view — VERIFIED (substance; exact wording not quotable)

- **Citation:** Galbraith, J. R. (1974). Organization design: An information processing view. *Interfaces*, 4(3), 28–36. https://doi.org/10.1287/inte.4.3.28 (Expanded in his 1973 book *Designing Complex Organizations*, Addison-Wesley.)
- **What the source says:**
  - Abstract: "explain why task uncertainty is related to organizational form", building on Herbert Simon's theory of cognitive limits.
  - Article excerpts (OCR'd text found by search): rising uncertainty requires more information processing during execution. Rules, the hierarchy (exceptions are referred upward) and goal-setting are the basic mechanisms. When exceptions "begin to overload the hierarchy", the organization must respond.
  - The four strategies are confirmed by the article's section headings ("Creation of Self-Contained Tasks", introduced as "the second method of reducing the amount of information processed") and by several secondary summaries. Two reduce the need for information processing: **creating slack resources** and **creating self-contained tasks**. Two increase capacity: **investing in vertical information systems** and **creating lateral relations** (direct contact, liaison roles, task forces, teams). Galbraith notes that slack is costly.
- **Lead accuracy:** correct as written: uncertainty means more information to process; the two responses (reduce the need, or raise capacity); exceptions sent up the hierarchy overload it.
- **Blog may say:** "Jay Galbraith argued that the less predictable the work, the more information has to move while it's being done. You can either make tasks more self-contained so less needs to move, or build better ways for people to coordinate. Pushing every exception up to the boss stops working fast."
- **Limits:** conceptual framework from 1974, not an experiment. I could not quote it verbatim: the full text was reachable only as partial OCR (the MIT working-paper copy returned HTTP 429). Paraphrase it; do not put words in quotation marks.

## 4. Bernstein, Shore & Lazer — intermittent interaction — VERIFIED (full text read)

- **Citation:** Bernstein, E., Shore, J., & Lazer, D. (2018). How intermittent breaks in interaction improve collective intelligence. *PNAS*, 115(35), 8734–8739. https://doi.org/10.1073/pnas.1802407115 (open access; Harvard DASH copy: https://dash.harvard.edu/handle/1/42742514)
- **Design (from Methods):** groups of three ("triads") in a university lab, drawn from the subject pool. Each solved Euclidean traveling-salesperson maps of **25 cities**. A trial was **17 rounds** of at most 50 seconds each. Conditions: **constant** influence (every round, members saw the others' previous solutions), **intermittent** influence (only on **rounds 4, 7, 10, 13 and 16**, i.e. every third round) and **none**. Subjects took part in several treatments. Map 6 was dropped after a programming error, leaving maps 1–5.
- **Results:**
  - **Optimum found:** constant 33.3% of trials, intermittent **48.3%**, none 44.1%. Only the intermittent–constant difference was tested as significant, in a logistic regression with controls.
  - **Mean solution:** intermittent was as good as constant. No-influence groups were worse.
  - "Solutions improved most on rounds with social influence after a period of separation." Even leading players improved on those rounds, so learning ran both ways, not only from the best player to the others.
  - **Relevant to agent memory:** letting subjects store and reload their own best solution acted like constant influence. It raised the mean but reduced exploration.
- **Lead accuracy:** correct as written: 3-person groups, TSP, constant / intermittent / none; intermittent groups found excellent solutions often while keeping a high average.
- **Blog may say:** "In a lab experiment where three-person groups solved route-planning puzzles, groups that saw each other's work only every third round found the best route about as often as people working alone, and kept an average as high as groups that always shared."
- **Limits:** a single well-defined puzzle with a known optimum. Small groups of anonymous students, about 14 minutes per trial. The authors name the boundary themselves: the effect should not hold where exploration or learning is unnecessary (simple or "smooth" problems, pure coordination tasks) or where the problem is so rugged that borrowing part of a neighbor's solution doesn't help. "Every third round" was the one schedule tested, not an optimum.

## 5. Mason & Watts — efficient networks did better — VERIFIED

- **Citation:** Mason, W., & Watts, D. J. (2012). Collaborative learning in networks. *PNAS*, 109(3), 764–769. https://doi.org/10.1073/pnas.1110069108 (online December 2011; PMC3271930)
- **What the source says (abstract):** "a series of **256 Web-based experiments** in which **groups of 16 individuals** collectively solved a complex problem and shared information through different communication networks." Sharing beat independent search because good solutions could spread. Unlike earlier work, "efficient networks outperformed inefficient networks, even in a problem space with qualitative properties thought to favor inefficient networks." The authors explain this through individual explore/exploit decisions, which depended on network structure, on strategy and on the relative payoff of the peaks.
- **Design (from the preprint "Collective problem solving in networks", via search snippets):** the "Wildcat Wells" game. Players searched a 2-D map for hidden "oil", with **15 rounds**. Every network had 16 nodes and **3 neighbors each**. There was a 24-session no-network baseline. Players saw their neighbors' results.
- **Lead accuracy:** 256 experiments and 16-person groups are correct. "Efficient information-spreading networks outperformed less efficient ones in their setting" is correct.
- **Blog may say:** "But slowing communication isn't a rule. In 256 online experiments with 16-person groups, Mason and Watts found that networks which spread information faster did better, even on a problem designed to reward slower spreading."
- **Limits:** online participants, one search game with a hidden payoff landscape, short sessions, and every network had the same number of links per person. It conflicts with Bernstein et al. only on the surface: the tasks, group sizes and manipulations differ (network shape vs. timing). Present the two together as "it depends on the task".

## 6. Shore, Bernstein & Lazer — "Facts and Figuring" — VERIFIED

- **Citation:** Shore, J., Bernstein, E., & Lazer, D. (2015). Facts and figuring: An experimental investigation of network structure and performance in information and solution spaces. *Organization Science*, 26(5), 1432–1446. https://doi.org/10.1287/orsc.2015.0980 (preprint: arXiv:1406.7586)
- **What the source says (abstract):** lab experiment varying the structure of **16-person networks**. "Dense clustering encourages members of a network to generate more diverse information but discourages them from generating diverse theories; that is, clustering promotes exploration in information space but decreases exploration in solution space." The structure that helps one part of problem solving can hurt the other.
- **Lead accuracy:** correct as written.
- **Blog may say:** "In an experiment with 16-person networks, tightly knit groups gathered a wider range of facts but settled on a narrower range of explanations for them."
- **Limits:** one lab task, a structured puzzle with clues and a solution, run with students. "Clustered" means a specific network manipulation, not "a team that talks a lot". The advice we draw from it ("share evidence separately from conclusions") is our inference, not a tested intervention.

## 7. Transactive memory / mystery-clue experiment — CORRECTED (narrow the claim)

- **Paper identified:** Stasser, G., Stewart, D. D., & Wittenbaum, G. M. (1995). Expert roles and information exchange during discussion: The importance of knowing who knows what. *Journal of Experimental Social Psychology*, 31(3), 244–265. https://doi.org/10.1006/jesp.1995.1012. The founder's guess was right. Do not confuse it with Stewart & Stasser (1995), *JPSP* 69, 619–628, a separate paper on expert roles and collective recall.
- **What can be confirmed (the publisher abstract is paywalled and hidden in OpenAlex and Semantic Scholar; these come from secondary sources quoting or summarizing it):**
  - Task: a homicide mystery. The group held all the clues, but each member read only a subset of the clues critical to identifying the guilty suspect (a hidden profile). One review describes three-person groups.
  - Two manipulations: **forewarning** (each member privately told they would get extra information about a particular suspect) and **expert-role assignment** (members' expertise publicly identified to the whole group at the start of discussion).
  - Result: the bias toward discussing shared information was reduced by expert-role assignment but **not** by forewarning. Summaries also say groups with publicly identified experts mentioned and repeated more critical unshared information. A later hidden-profile meta-analysis ("Twenty-five years of hidden profiles in group decision making", via search snippet) says expert designation **reduced but did not eliminate** the advantage of shared information.
- **Corrections to the lead:**
  - "Privately telling individuals did not help": supported (forewarning).
  - "More unique clues shared": supported.
  - "**Correct suspect identified more often**": **not confirmed** from any source I could read. Drop it, or write "and the groups were better placed to solve it" only once someone has read the full paper.
  - Group size of three: secondary sources only.
- **Blog may say:** "In a classic murder-mystery experiment, groups discussed more of the clues that only one member held when everyone knew who held which clues. Privately telling each person what they alone knew didn't help."
- **Limits:** student groups, one short discussion task with a planted answer. The effect shrinks but does not remove the bias toward discussing what everyone already knows. The point about records of actual work beating titles is our extension and was not tested here: the "expertise" in this study was simply who had been given which clues.

## 8. Carlile — boundary objects — CORRECTED (drop "year-long" and the example list)

- **Citation:** Carlile, P. R. (2002). A pragmatic view of knowledge and boundaries: Boundary objects in new product development. *Organization Science*, 13(4), 442–455. https://doi.org/10.1287/orsc.13.4.442.2953
- **What the source says (abstract):** "an ethnographic study … of how knowledge is structured differently across the **four primary functions** that are dependent on each other in the creation and production of a high-volume product." Knowledge is "localized, embedded, and invested" in each function, so working across functions creates problematic knowledge boundaries. A boundary object is "a means of representing, learning about, and transforming knowledge to resolve the consequences that exist at a given boundary."
- **Corrections to the lead:**
  - "**Year-long**": not stated in the abstract or any source I could read. Drop the duration, or confirm it in the full text.
  - "Drawings, prototypes" as the examples: also not confirmed from the abstract. Write "shared objects such as drawings and prototypes" only after checking the full text. Otherwise use "shared objects both sides can work on".
  - The lead's phrase "helped specialists expose and work through dependencies" is consistent with the abstract.
- **Blog may say:** "In an ethnographic study of product development, Paul Carlile found that knowledge stuck at the boundaries between functions, and that objects both sides could look at and change helped them see and work through how their work depended on each other."
- **Limits:** one firm, four functions, qualitative observation. It shows how boundary objects worked there, not that they cause better outcomes in general. Applying it to agent handoffs ("give the next agent something it can inspect, test or change") is our analogy.

## 9. Heath & Staudenmayer — coordination neglect — VERIFIED

- **Citation:** Heath, C., & Staudenmayer, N. (2000). Coordination neglect: How lay theories of organizing complicate coordination in organizations. *Research in Organizational Behavior*, 22, 153–191. https://doi.org/10.1016/S0191-3085(00)22005-4 (one reference list gives 155–193; the volume's table of contents and OpenAlex give 153–191)
- **What the source says (abstract and secondary excerpts):** organizations often fail to coordinate well because people's intuitive theories of organizing lead to **coordination neglect**. It has named parts: **partition focus** (attention goes to dividing the task rather than putting it back together), **component focus** (attention goes to individual components, e.g. highly specialized parts, rather than how they connect) and **failure to use ongoing communication** to integrate, made worse by the "curse of knowledge".
- **Lead accuracy:** correct. It is a theory chapter (ROB publishes review and theory chapters) that argues from prior research and examples. I could not read the full text to list its evidence base, so call it a "theory paper", not "a study found".
- **Blog may say:** "Chip Heath and Nancy Staudenmayer called it coordination neglect: people put their effort into dividing the work and perfecting their piece, and underestimate the work of fitting the pieces back together."
- **Limits:** conceptual. The "integrator questions" in the notes are our application.

## 10. Puranam — human–AI collaboration as organization design — VERIFIED

- **Citation:** Puranam, P. (2021). Human–AI collaborative decision-making as an organization design problem. *Journal of Organization Design*, 10(2), 75–80. https://doi.org/10.1007/s41469-021-00095-2
- **What the source says (abstract and excerpts):** "Drawing on research in organization design can help us to approach this experimentation systematically. I propose typologies for considering different forms of **division of labor** between human and algorithm as well as the **learning configurations** they are arranged in." He treats a human plus an algorithm as a small organization, defined by division of labor (dividing and allocating tasks) and integration of effort (information and rewards, handling exceptions). Decision outputs can sometimes be aggregated so errors cancel, which makes division of labor without specialization possible.
- **Lead accuracy:** correct, including the founder's own caveat: "conceptual framework, not proof of an architecture."
- **Blog may say:** "The management scholar Phanish Puranam argues that working with AI is an organization-design problem: who does which part, how the parts get combined, and how humans and machines learn from each other."
- **Limits:** a 6-page conceptual essay about one human and one algorithm making decisions, not about multi-agent coding swarms. No data.

---

## Notes for the writer

- **Bernstein vs. Mason & Watts** is the honest centerpiece: in one setting, intermittent contact helped; in another, faster information flow helped. Write "it depends on the task", not "agents should talk less".
- **Bernstein's storage result** applies directly to EOS-style project memory: making it easy to reload your own best answer reduced exploration. Memory has the same tradeoff as constant contact. Worth one sentence if the post recommends persistent memory.
- **Safe numbers** (all confirmed): 3-person groups; 25-city maps; 17 rounds; shared every third round; optimum 48% vs. 33% (intermittent vs. constant), 44% working alone; 256 experiments × 16 people; 16-person networks (Shore 2015); six firms (Lawrence & Lorsch).
- **Do not state:** "year-long" (Carlile); "identified the correct suspect more often" (Stasser); any verbatim Galbraith quotation.
