# Pontis Labs

A free, open CCNA 200-301 (v1.1) trainer that runs in your browser: hands-on labs on simulated routers and
switches, 2,208 flashcards, a subnetting trainer and practice exams, in one HTML file.

[![Tests](https://github.com/mkdanish/pontis-labs/actions/workflows/tests.yml/badge.svg)](https://github.com/mkdanish/pontis-labs/actions/workflows/tests.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Content: CC BY-SA 4.0](https://img.shields.io/badge/content-CC%20BY--SA%204.0-lightgrey.svg)](LICENSE-CONTENT.md)
[![Support me on Ko-fi](https://img.shields.io/badge/Ko--fi-support%20me-72a4f2?logo=ko-fi&logoColor=white)](https://ko-fi.com/nominalpotato)

![A lab in progress: the task list on the left, the topology and a switch console on the right](docs/lab.png)

## Download

Get **PontisLabs.html** from the [latest release](https://github.com/mkdanish/pontis-labs/releases/latest) and open
it in Chrome, Edge, Firefox or Safari.

One file. Nothing to install, no account, no network — it works on a plane. Your progress is saved in that browser.

## What is inside

- **42 labs**, from first steps to expert level: VLANs, trunks, STP, EtherChannel, inter-VLAN routing, static
  routes, OSPF, IPv6, DHCP, DNS, NAT, NTP, SNMP, syslog, SSH, ACLs, port security, DHCP snooping and dynamic ARP
  inspection, plus troubleshooting tickets. You type real commands on each device's console and every task is
  checked against the running network, not against a script.
- **A simulated IOS** with abbreviations (`sh ip int br`), Tab completion, `?` help, command history, `--More--`
  paging and a running-config that reflects what you typed. Names such as hostnames, VLAN names and descriptions
  are accepted in any case; passwords, secrets, user names, SNMP communities and the VTP domain stay
  case-sensitive, as on real equipment.
- **A live topology diagram** with port lights (forwarding, blocking, down, err-disabled), the subnet on each
  cable, and interface addresses that appear as you configure them. It zooms and pans.
- **70 drill decks, 2,208 cards**: flashcards with spaced repetition, fill-in tables, outcome grids, ordering
  drills and a 60-second speed round, organised by exam domain and topic.
- **A subnetting trainer** that generates endless problems and shows the working, down to the 32 bits.
- **Practice exams** drawn from 199 original questions, weighted like the real exam: quick practice, quizzes by
  domain or topic, retry-what-you-missed, and a 120-minute simulation with 100 questions and 3 hands-on labs drawn
  from a bank of 10.
- **A topic map** of all 53 exam topics, showing which decks, labs and questions practise each one, and a
  readiness figure weighted by the exam blueprint.

![A flashcard in the OSPF deck with its answer showing and the four grading buttons](docs/drills.png)

![The progress page: how ready each domain is, labs done, cards mastered and questions right](docs/progress.png)

## Saving your progress

Progress — labs, cards, subnetting, exam results — is saved in the browser you study in, and stays until you clear
that site's data. There is no account and nothing is sent anywhere.

To keep a backup, or to move to another computer, use **Export progress** on the Progress page and **Import
progress** on the other machine. Where a browser refuses downloads, **Show it as text** gives you the same backup to
copy out and paste back.

## Build it yourself

```
git clone https://github.com/mkdanish/pontis-labs.git
cd pontis-labs
npm install

npm run build          # dist/: index.html, app.js, app.css
npm run standalone     # dist-standalone/PontisLabs.html, the single offline file
npm test               # plays every lab's solution and checks every task, deck and question
npm run test:ui        # the whole app in a real browser (needs Playwright, see CONTRIBUTING.md)
```

To try the web build, serve `dist/` with any static server, for example
`python3 -m http.server 8765 --directory dist`, then open <http://localhost:8765>.

Node 20 or newer. The only build dependency is esbuild; the app itself has no runtime dependencies at all.

### Hosting it

Any static host will do — the build is three files, or one if you use the standalone build. This repository also
carries a workflow that publishes the single file to GitHub Pages: turn it on in **Settings → Pages → Build and
deployment → Source: GitHub Actions**, or delete `.github/workflows/pages.yml` if you would rather not.

---

## For developers

### Where things are

| Folder | What it holds |
| --- | --- |
| `src/core/util.js` | IPv4 and IPv6 math, MAC address formats, text and list helpers |
| `src/ios/` | The simulated IOS: devices (`device.js`), the command grammar (`grammar.js`), command-line sessions (`session.js`, `pc.js`), the commands (`cmds_*.js`), show output (`show*.js`) and the running-config (`runconfig.js`) |
| `src/net/` | The simulated network: `net.js` works out link, switching and routing state from the configurations; `fwd.js` forwards packets (ARP, ping, NAT, DHCP, DNS); `acl.js` matches ACLs |
| `src/sim.js` | Builds a lab's network, runs its clock, saves and restores it |
| `src/labs/` | One file of labs per topic, the exam lab bank (`exam.js`), grading (`checks.js`), shared helpers (`helpers.js`) and `solve.js`, which plays a solution for the tests |
| `src/study/` | Flashcard decks per exam domain (`d1.js` to `d6.js`), the exam topic list (`blueprint.js`), subnetting problems (`subnet.js`) |
| `src/exam/` | Practice exam questions |
| `src/ui/` | The web app: pages (`app.js`), a lab (`labview.js`), the console (`terminal.js`), the diagram (`topology.js`), exams (`exam.js`), drills (`drills.js`), saving (`store.js`) |
| `test/` | `run-tests.js` (every lab), `case.mjs` (names typed in another case), `decks.mjs` (content), `ui*.cjs` (browser tests), `run-ui.mjs` (serves the build and runs them all) |
| `tools/segplan.mjs` | Works out the subnets each lab cable carries, which the diagrams print |
| `web/index.html` | The page shell: the header, the tab bar and the footer. The build inlines the styles and the script into it. |

### Follow one command through the code

1. A lab is a plain object in `src/labs/`: devices with a starting configuration, cables, tasks (each with a
   `check` function) and a solution.
2. `buildLab()` in `sim.js` creates a `Network` (`net/net.js`) with one `Device` (`ios/device.js`) per device and
   types each starting configuration.
3. The learner types a line in the console (`ui/terminal.js`). The `Session` (`ios/session.js`) matches it against
   the grammar (`ios/grammar.js`) and runs the command's handler (`ios/cmds_*.js`), which changes `device.cfg`.
4. `Network.compute()` works out the new state from every configuration: links, spanning tree, addresses, routing
   tables, OSPF. `fwd.js` answers pings and connections from that state.
5. The lab page (`ui/labview.js`) runs each task's check (`labs/checks.js`), turns finished tasks green and saves
   the lab (`ui/store.js`).

### Colours on older browsers

`build.js` adds a block of plain colours to `app.css` for browsers that do not know `light-dark()` (Safari before
17.5), so the app keeps its light and dark colours there. `test/ui12.cjs` checks that both ways of writing them
resolve to the same colour.

### Where progress lives

`ui/store.js` is the whole of it: three objects in `localStorage` (progress, the flashcard schedule, exam results),
plus one key per lab and one for an exam set still in progress. Every change is written straight away. Nothing is
sent anywhere, there is no account and no server, and Export/Import on the Progress page moves it all as one JSON
file.

### Names used throughout

| Name | Meaning |
| --- | --- |
| `net` | the `Network` of a lab |
| `S`, `st` | the state `compute()` worked out (`net.st`) |
| `d`, `dev` | a device; `d.cfg` is its configuration, `d.rt` its runtime state (ARP and MAC tables, leases...), `d.vdb` a switch's VLAN database |
| `n`, `ifn` | a full interface name such as `GigabitEthernet0/1`; `i` is that interface's settings |
| `lp` | a switch's logical port: a port, or a port-channel |
| `nh` | a next hop |
| `ipn` | an IPv4 address as a 32-bit number (`ip2n('10.0.0.1')`) |
| `c` | the context of a CLI command: `c.dev`, `c.cfg`, `c.a` (what the parser captured), `c.neg` (a `no` command), `c.out()` |
| `t` | what a task check receives: `t.ifUp('R1', 'g0/1')`, `t.ping('PC1', '10.0.0.1')`... |

### Code style

The code is kept short: small functions and blocks often sit on one line, and course content keeps one card,
question or lab task per line, like rows in a table. Every file starts with a comment that says what it holds, and
functions whose names do not say it all have a one-line comment above them.

## Contributing

Corrections and additions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). One rule above all others: nothing
taken from a real exam, a dump site or anyone's paid course.

## Licence

| | |
| --- | --- |
| The code | [MIT](LICENSE) |
| The study content — cards, questions, labs, explanations | [CC BY-SA 4.0](LICENSE-CONTENT.md) |
| Fonts and build tools | [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) |

If you reuse the study content, this is the notice to carry with it:

> "Pontis Labs" by Muhammad Khan is licensed under CC BY-SA 4.0.
>
> Note: Portions of this study material were generated with AI assistance and curated/edited by the author.

## Trademarks and disclaimer

CCNA, Cisco, Catalyst and IOS are trademarks or registered trademarks of Cisco Systems, Inc. and/or its affiliates
in the U.S. and other countries. Pontis Labs is an independent study tool. It is not affiliated with, sponsored by
or endorsed by Cisco.

Pontis Labs contains no Cisco software. The routers, switches and their commands are simulated, and their behaviour
and output can differ from real equipment. The practice questions and labs are original and are not taken from any
Cisco exam. Using Pontis Labs does not guarantee a passing score.

## Support

Pontis Labs is free and always will be. If it helped you pass, you can buy me a coffee. Starring the repository and
reporting a wrong answer help just as much.

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/I1Z62CEYZ4)
