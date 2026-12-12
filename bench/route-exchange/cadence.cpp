// Single-process, four-treatment CVRP experiment. Compile this file alone.
// The original streaming entry point has an implicit return valid only for main.
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wreturn-type"
#define main unused_stream_entry_point
#include "search.cpp"
#undef main
#pragma GCC diagnostic pop
#include <ctime>
#include <iomanip>

namespace cadence {
constexpr int lanes = 4, stages = 3, perStage = 4, attempts = 8;
constexpr int blocks = stages * perStage;
using Policies = std::array<Settings, stages * lanes>;
enum class Mode { Private, Serial, Winner, Merge };

struct Solution {
    int cost = std::numeric_limits<int>::max();
    Plan routes;

    void consider(int value, const Plan& p) {
        if (value >= cost) return;
        cost = value;
        routes = p;
        // A route has no repeated vertices, so endpoints determine orientation.
        for (auto& r : routes) if (r.front() > r.back()) std::reverse(r.begin(), r.end());
        std::sort(routes.begin(), routes.end());
    }
};

struct Change {
    int lane, parentCost, saving;
    Plan before, after;
};
struct Witness {
    int block = 0, original = 0, bestComplete = 0, cost = 0;
    std::vector<Change> components;
};

struct Result {
    Witness witness;
    uint64_t firstDigest = 14695981039346656037ULL;
    // FNV-1a over little-endian counts and customer IDs in proposal order.
    void fingerprint(const Plan& p) {
        auto add = [&](uint32_t word) {
            for (int b = 0; b < 4; ++b) {
                firstDigest ^= (word >> (8*b)) & 255;
                firstDigest *= 1099511628211ULL;
            }
        };
        add(uint32_t(p.size()));
        for (auto& r : p) {
            add(uint32_t(r.size()));
            for (int v : r) add(v);
        }
    }
    Solution best;
    int proposals = 0, splices = 0, mixedSplices = 0, losingSplices = 0;
    Path history;
    double cpuMs = 0;
};

struct Component {
    // A sparse mask of the original route indices replaced by this component.
    Path mask;
    Plan replacement;
    int gain = 0;
    int lane = 0, parentCost = 0;
    bool losing = false;
};

int routeCost(const Instance& g, const Path& route) {
    int total = 0, prev = 0;
    for (int v : route) { total += g.d[prev][v]; prev = v; }
    return total + g.d[prev][0];
}

struct Exchange {
    const Instance& g;
    const Solution& base;
    Path owner, oldCosts;
    std::vector<Component> gains;

    Exchange(const Instance& instance, const Solution& parent) :
        g(instance), base(parent), owner(g.n) {
        for (int i = 0; i < int(base.routes.size()); ++i) {
            for (int v : base.routes[i]) owner[v] = i;
            oldCosts.push_back(routeCost(g, base.routes[i]));
        }
    }

    void collect(const Plan& trial, int cost, int lane) {
        // Contract each new route into the old routes it intersects. The
        // connected components are identical to those of the bipartite graph.
        int m = int(base.routes.size());
        Path root(m);
        std::iota(root.begin(), root.end(), 0);
        auto find = [&](int i) {
            while (i != root[i]) { root[i] = root[root[i]]; i = root[i]; }
            return i;
        };
        for (auto& r : trial) {
            int first = find(owner[r.front()]);
            for (int v : r) root[find(owner[v])] = first;
        }
        std::vector<Component> parts(m);
        for (int i = 0; i < m; ++i) {
            auto& c = parts[find(i)];
            c.mask.push_back(i);
            c.gain += oldCosts[i];
        }
        for (auto& r : trial) {
            auto& c = parts[find(owner[r.front()])];
            c.gain -= routeCost(g, r);
            c.replacement.push_back(r);
        }
        for (auto& c : parts) if (c.gain > 0) {
            c.lane = lane;
            c.parentCost = cost;
            c.losing = cost > base.cost;
            gains.push_back(std::move(c));
        }
    }

    void apply(Result& out) {
        // Equal savings keep encounter order (lane, then proposal, then root).
        std::stable_sort(gains.begin(), gains.end(),
                         [](auto& a, auto& b){ return a.gain > b.gain; });
        Path used(base.routes.size());
        Plan plan;
        int value = base.cost, groups = 0;
        bool losing = false;
        std::vector<const Component*> selected;
        for (auto& c : gains) {
            if (std::any_of(c.mask.begin(), c.mask.end(), [&](int v){ return used[v]; }))
                continue;
            for (int i : c.mask) used[i] = 1;
            plan.insert(plan.end(), c.replacement.begin(), c.replacement.end());
            selected.push_back(&c);
            value -= c.gain;
            groups |= 1 << (c.lane / 2);
            losing |= c.losing;
        }
        for (size_t i = 0; i < used.size(); ++i)
            if (!used[i]) plan.push_back(base.routes[i]);
        g.validate(plan);
        if (g.cost(plan) != value) throw std::runtime_error("Component savings mismatch");
        // out.best already covers the incumbent and every complete proposal.
        if (value < out.best.cost) {
            if (!out.splices || (losing && !out.losingSplices)) {
                Witness w{int(out.history.size())+1, base.cost, out.best.cost, value, {}};
                for (auto* c : selected) {
                    Change change{c->lane, c->parentCost, c->gain, {}, c->replacement};
                    for (int index : c->mask) change.before.push_back(base.routes[index]);
                    w.components.push_back(std::move(change));
                }
                out.witness = std::move(w);
            }
            out.best.consider(value, plan);
            ++out.splices;
            out.mixedSplices += groups == 3;
            out.losingSplices += losing;
        }
    }
};

// Preserve Search::run's initialization, RNG draw order and within-lane
// annealing. Report every proposal, even those the trajectory does not accept.
template<class Sink>
void propose(const Instance& g, const Settings& cfg, const Plan& input, Sink record) {
    Search search(g, cfg);
    for (int cycle = 0; cycle < cfg.restarts; ++cycle) {
        int steps = cfg.starts/cfg.restarts + (cycle < cfg.starts%cfg.restarts);
        Plan current = input.empty() ? search.initialize() : input;
        int currentCost = g.cost(current);
        bool optimized = false;
        for (int k = 0; k < steps; ++k) {
            Plan candidate = current;
            if (k || !input.empty()) search.perturb(candidate);
            search.optimize(candidate, optimized ? &current : nullptr);
            g.validate(candidate);
            int cost = g.cost(candidate);
            record(candidate, cost);
            double temp = cfg.temperature * currentCost / current.size() * (1.0 - 0.9*k/steps);
            if (cost <= currentCost || (temp > 0 && search.rng.unit() < std::exp((currentCost-cost)/temp))) {
                current = std::move(candidate);
                currentCost = cost;
                optimized = true;
            }
        }
    }
}

Result run(const Instance& g, const Policies& policies, int seed, Mode mode) {
    auto start = std::clock();
    Result out;
    std::array<Solution, lanes> local;
    for (int block = 0; block < blocks; ++block) {
        const Solution parent = out.best;
        Exchange exchange(g, parent);
        const bool merge = block > 0 && mode == Mode::Merge;
        for (int lane = 0; lane < lanes; ++lane) {
            Settings cfg = policies[(block / perStage) * lanes + lane];
            cfg.seed = 1 + ((seed * blocks + block) * lanes + lane);
            cfg.starts = attempts;
            if (block) cfg.restarts = 1;
            // Copy before recording improvements. The lane's initial plan
            // cannot change mid-search, including in serial and private modes.
            Solution winner = mode == Mode::Private ? local[lane] :
                              block && mode == Mode::Serial ? out.best : parent;
            const Plan input = winner.routes;
            propose(g, cfg, input, [&](const Plan& trial, int cost) {
                ++out.proposals;
                if (!block) out.fingerprint(trial);
                winner.consider(cost, trial);
                if (merge) exchange.collect(trial, cost, lane);
            });
            if (mode == Mode::Private) local[lane] = winner;
            out.best.consider(winner.cost, winner.routes);
        }
        if (merge) exchange.apply(out);
        g.validate(out.best.routes);
        if (g.cost(out.best.routes) != out.best.cost) throw std::runtime_error("Cost mismatch");
        out.history.push_back(out.best.cost);
    }
    out.cpuMs = 1000.0 * (std::clock() - start) / CLOCKS_PER_SEC;
    return out;
}

void printPath(const Path& r) {
    std::cout << '[';
    for (size_t i = 0; i < r.size(); ++i) std::cout << (i ? "," : "") << r[i];
    std::cout << ']';
}

void printPlan(const Plan& plan) {
    std::cout << '[';
    for (size_t i = 0; i < plan.size(); ++i) {
        if (i) std::cout << ',';
        printPath(plan[i]);
    }
    std::cout << ']';
}

void print(const Result& r, bool isMerge = false) {
    std::cout << "{\"cost\":" << r.best.cost << ",\"routes\":";
    printPlan(r.best.routes);
    std::cout << ",\"firstDigest\":\"" << std::hex << std::setw(16) << std::setfill('0')
              << r.firstDigest << std::dec << "\",\"cpuMs\":" << std::fixed << std::setprecision(3) << r.cpuMs
              << ",\"proposals\":" << r.proposals << ",\"history\":";
    printPath(r.history);
    std::cout << ",\"firstCost\":" << r.history.front()
              << ",\"splices\":" << r.splices << ",\"mixedSplices\":" << r.mixedSplices
              << ",\"losingSplices\":" << r.losingSplices;
    if (isMerge) {
        const Witness& w = r.witness;
        std::cout << ",\"witness\":";
        if (!w.block) std::cout << "null";
        else {
            std::cout << "{\"block\":" << w.block << ",\"original\":" << w.original
                      << ",\"bestComplete\":" << w.bestComplete << ",\"cost\":" << w.cost
                      << ",\"components\":[";
            bool comma = false;
            for (auto& c : w.components) {
                if (comma) std::cout << ',';
                comma = true;
                std::cout << "{\"lane\":\"" << char('A'+c.lane) << "\",\"parentCost\":" << c.parentCost
                          << ",\"saving\":" << c.saving << ",\"before\":";
                printPlan(c.before);
                std::cout << ",\"after\":";
                printPlan(c.after);
                std::cout << '}';
            }
            std::cout << "]}";
        }
    }
    std::cout << '}';
}
} // namespace cadence

int main() {
    using namespace cadence;
    try {
        Instance g;
        g.read();
        int seed;
        if (!(std::cin >> seed) || seed < 0 || seed > 100) throw std::runtime_error("Invalid seed");
        Policies policies{};
        for (auto& s : policies) {
            if (!(std::cin >> s.strategy >> s.destroy >> s.fraction >> s.regret
                           >> s.noise >> s.temperature >> s.restarts) ||
                s.strategy < 0 || s.strategy > 3 || s.destroy < 0 || s.destroy > 4 ||
                s.fraction < 0.05 || s.fraction > 0.45 || s.regret < 1 || s.regret > 3 ||
                s.noise < 0 || s.noise > 0.30 || s.temperature < 0 || s.temperature > 0.08 ||
                s.restarts < 1 || s.restarts > attempts)
                throw std::runtime_error("Invalid policy row");
        }
        std::cout << "{\"private\":";
        print(run(g, policies, seed, Mode::Private));
        std::cout << ",\"serial\":";
        print(run(g, policies, seed, Mode::Serial));
        std::cout << ",\"winner\":";
        print(run(g, policies, seed, Mode::Winner));
        std::cout << ",\"merge\":";
        print(run(g, policies, seed, Mode::Merge), true);
        std::cout << "}\n";
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
    return 0;
}
