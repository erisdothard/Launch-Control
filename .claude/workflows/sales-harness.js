export const meta = {
  name: 'sales-harness',
  description: 'Launch Control sales harness: advisor sets the product, Fable leads, Opus investigates and reviews, output becomes crew settings',
  whenToUse: 'Re-run to check the product and buyer against the market, aim every part of sales at that buyer, and turn the findings into settings for the outreach crew',
  phases: [
    { title: 'Product', detail: 'Advisor checks product.md against outside market proof' },
    { title: 'Brief', detail: 'Fable reads the product, the last run and the latest results, and assigns questions', model: 'fable' },
    { title: 'Investigate', detail: 'Opus investigators, each aimed at the product buyer, each with its own reviewer' },
    { title: 'Decide', detail: 'Fable writes the report and the proposed crew settings', model: 'fable' },
  ],
}

const H = args.harnessDir
const RUN = args.outDir
const RULES = `Read ${H}/brief.md and ${H}/product.md first and follow the brief's rules exactly. The only files you may write are inside ${RUN}/.`

const PRODUCT = { type: 'object', properties: {
  product: { type: 'string' }, buyer: { type: 'string' },
  holds: { type: 'boolean' }, sources: { type: 'number' },
  changes: { type: 'string' } },
  required: ['product', 'buyer', 'holds', 'sources', 'changes'] }

const ASSIGN = { type: 'object', properties: {
  whats_changed: { type: 'string' },
  results: { type: 'string' },
  assignments: { type: 'array', items: { type: 'object', properties: {
    key: { type: 'string' }, question: { type: 'string' }, focus: { type: 'string' } }, required: ['key', 'question', 'focus'] } } },
  required: ['whats_changed', 'results', 'assignments'] }

const FINDING = { type: 'object', properties: {
  key: { type: 'string' }, verdict: { type: 'string' },
  confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  claims: { type: 'array', items: { type: 'object', properties: {
    claim: { type: 'string' }, evidence: { type: 'string' }, kind: { type: 'string', enum: ['checked', 'judgment'] } },
    required: ['claim', 'evidence', 'kind'] } },
  crew_changes: { type: 'array', items: { type: 'object', properties: {
    file: { type: 'string' }, change: { type: 'string' }, why: { type: 'string' } }, required: ['file', 'change', 'why'] } },
  actions: { type: 'array', items: { type: 'object', properties: {
    action: { type: 'string' }, why: { type: 'string' }, who: { type: 'string', enum: ['claude', 'eris_max'] } },
    required: ['action', 'why', 'who'] } },
  unknowns: { type: 'array', items: { type: 'string' } },
  file: { type: 'string' } },
  required: ['key', 'verdict', 'confidence', 'claims', 'crew_changes', 'actions', 'unknowns', 'file'] }

const REVIEW = { type: 'object', properties: {
  score: { type: 'number' },
  checked: { type: 'array', items: { type: 'object', properties: {
    claim: { type: 'string' }, result: { type: 'string', enum: ['confirmed', 'wrong', 'cannot_check'] }, note: { type: 'string' } },
    required: ['claim', 'result', 'note'] } },
  rework: { type: 'string' } },
  required: ['score', 'checked', 'rework'] }

const FINAL = { type: 'object', properties: {
  one_line: { type: 'string' }, report_path: { type: 'string' }, crew_update_path: { type: 'string' },
  needs_eris: { type: 'array', items: { type: 'string' } } },
  required: ['one_line', 'report_path', 'crew_update_path', 'needs_eris'] }

// 1. Product: the advisor checks the one decision everything reads
phase('Product')
const product = await agent(`${RULES}
Check ${H}/product.md against outside market evidence (five independent external sources per claim; see ${H}/options/proven-products.md for what was already found, and open the pages yourself). Say whether the product and buyer still hold. If the evidence now points elsewhere, say exactly what should change, but do NOT edit product.md: the owners approve changes.`,
  { label: 'advisor: product check', agentType: 'advisor', model: 'opus', schema: PRODUCT })
if (!product) throw new Error('advisor returned nothing; stopping so nothing runs on an unchecked product')
log(`Product ${product.holds ? 'holds' : 'is in question'} (${product.sources} sources): ${product.buyer}`)
const AIM = `THE PRODUCT: ${product.product}\nTHE BUYER: ${product.buyer}`

const DEFAULTS = [
  ['conversations', 'Where can Launch Control reach many of THE BUYER, and how do sellers of this kind of product already win clients in that market? Rank the channels by how many right-fit conversations each can start, with outside evidence, and give first steps and targets for the top three.'],
  ['list', 'Does the outreach crew find THE BUYER? Read tools/leadgen/leadgen/prompt.py, tools/leadgen/config.yaml and the leads added since the last run. Say exactly what points elsewhere, and write the changes as crew_changes.'],
  ['message', 'Do the crew\'s waiting drafts (email_campaigns with status draft and their campaign_recipients) and its writing rules (tools/leadgen/leadgen/outreach_writer.py) sell THE PRODUCT to THE BUYER the way proven sellers of it do? Quote examples. Write the rule changes as crew_changes.'],
  ['build', 'What is missing to deliver THE PRODUCT to a first client? Start from ' + H + '/built.md and the "missing" list in product.md; check only the parts in question in the code. Rank the gaps by what a first client cannot do without.'],
  ['delivery', 'Will mail from the sending domain reach THE BUYER\'s inbox? Check what changed since the last run in the send pattern, limits and setup, including whether draft sends still skip the per-address daily limit.'],
  ['prospects', 'Find up to 15 real companies that are THE BUYER, verified from their own sites (the problem visible: no instant reply, a contact form only, no booking or deposit), not already in the CRM leads table. Write them to new-companies.csv in the run folder with the evidence URL for each.'],
]

// 2. Brief: Fable aims every question at the product buyer and reads the latest results
phase('Brief')
const brief = await agent(`You lead this team. ${RULES}
${AIM}
Read the newest folder in ${args.runsDir} other than ${RUN}. Pull the latest RESULTS from the live database since that run: leads added by segment, emails sent, human replies, positive replies, meetings, deals (results only; never use them as proof of what sells). Then sharpen each default question below for this run: what the last run left open and what this run must prove. Keep the keys. Replace THE BUYER and THE PRODUCT with the actual wording.
${DEFAULTS.map(q => `- ${q[0]}: ${q[1]}`).join('\n')}`,
  { label: 'lead: brief', model: 'fable', schema: ASSIGN })
const assignments = (brief && brief.assignments && brief.assignments.length) ? brief.assignments
  : DEFAULTS.map(q => ({ key: q[0], question: q[1].replace(/THE BUYER/g, product.buyer).replace(/THE PRODUCT/g, product.product), focus: '' }))
if (brief) log(`Results since last run: ${brief.results}`)

const investigate = (a, note) => agent(`You are the "${a.key}" investigator. ${RULES}
${AIM}
YOUR QUESTION: ${a.question}
FOCUS FROM THE LEAD: ${a.focus}
${note ? `YOUR REVIEWER SENT THIS BACK. Fix it with evidence or withdraw the claim:\n${note}` : ''}
Write your full findings, with every source, to ${RUN}/${a.key}.md. Mark a claim "checked" only if you looked at the primary source yourself in this run. Any change you propose to the outreach crew (tools/leadgen/config.yaml, prompt.py, outreach_writer.py, .claude/agents/*.md) goes in crew_changes with the file, the exact change and why. Change no files yourself outside ${RUN}/.`,
  { label: `investigate: ${a.key}${note ? ' (rework)' : ''}`, phase: 'Investigate', model: 'opus', schema: FINDING })

const review = (f, round) => agent(`You review the "${f.key}" investigator's work, round ${round}. ${RULES}
${AIM}
Do not trust it. Re-check at least 5 of its most load-bearing "checked" claims yourself against the primary source, and check that its crew_changes would actually aim the crew at the buyer without breaking anything. Score 1 to 10. Also send it back (in rework) if the report is over 700 words, or if it reports on, chases or lists any single existing lead, thread or deal instead of totals. If anything is wrong or unbacked, put the exact problem in rework; otherwise leave rework empty.
FINDING:\n${JSON.stringify(f, null, 1)}`,
  { label: `review: ${f.key} r${round}`, phase: 'Investigate', model: 'opus', schema: REVIEW })

// 3. Each investigator gets its own reviewer and rework, all running side by side
phase('Investigate')
const results = await pipeline(assignments,
  a => investigate(a),
  async (f, a) => {
    if (!f) return null
    let cur = f, reviews = []
    for (let round = 1; round <= 2; round++) {
      const r = await review(cur, round)
      if (!r) break
      reviews.push(r)
      if (r.score >= 8 && !r.rework) break
      if (round === 2) break
      const fixed = await investigate(a, r.rework)
      if (fixed) cur = fixed
    }
    return { finding: cur, reviews }
  })
const done = results.filter(Boolean)
done.forEach(d => { const last = d.reviews[d.reviews.length - 1]; log(`${d.finding.key}: score ${last ? last.score : 'none'} after ${d.reviews.length} review(s)`) })

// 4. Decide: Fable writes the report and the crew settings for approval
phase('Decide')
const final = await agent(`You lead this team. ${RULES}
${AIM}
Write two files.
1. ${RUN}/report.md, in plain words for an owner who will not read long text: one line on where things stand; whether the product and buyer still hold (advisor: ${JSON.stringify(product)}); what the results since the last run show; the top things to do next, each tied to evidence; the few things only Eris or Max must decide (never a single existing lead, thread or deal: those are out of scope); a "Proof" section listing every investigator file, each reviewer's score and every claim the reviewers re-checked with the result. Leave out anything a reviewer marked wrong unless it was corrected.
2. ${RUN}/crew-update.md: every crew change the investigators proposed that their reviewer did not reject, merged and de-duplicated, grouped by file, each with the exact change and why. This is a proposal for Eris to approve; nothing is applied.
FINDINGS AND REVIEWS:\n${JSON.stringify(done, null, 1)}`,
  { label: 'lead: decide', model: 'fable', schema: FINAL })

return { product, final, scores: done.map(d => ({ key: d.finding.key, rounds: d.reviews.length, score: d.reviews.length ? d.reviews[d.reviews.length - 1].score : null, confirmed: d.reviews.flatMap(r => r.checked).filter(c => c.result === 'confirmed').length, wrong: d.reviews.flatMap(r => r.checked).filter(c => c.result === 'wrong').length })) }
