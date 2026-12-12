// CVRP worker, C++17. The first input block is n, capacity, then n (x,y,demand)
// triples starting at the depot. Each following request supplies the fields in
// Settings order and an optional plan encoded as count, then length + customer
// IDs per route. The response is one locally optimal JSON plan per iteration.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <numeric>
#include <stdexcept>
#include <vector>

using Path = std::vector<int>;
using Plan = std::vector<Path>;

struct Settings {
    int seed, starts, strategy, destroy;
    double fraction;
    int regret;
    double noise, temperature;
    int restarts;
};

struct Random {
    uint64_t state;
    uint64_t next() {
        uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double unit() { return (next() >> 11) * 0x1.0p-53; }
    int index(int count) { return int(unit() * count); }
    template<class T> void shuffle(std::vector<T>& a) {
        for (int i = int(a.size()); i > 1; --i) std::swap(a[i-1], a[index(i)]);
    }
};

struct Instance {
    int n, capacity;
    Path x, y, demand;
    std::vector<Path> d, near;

    void read() {
        if (!(std::cin >> n >> capacity) || n < 2 || capacity < 1)
            throw std::runtime_error("Invalid instance header");
        x.resize(n); y.resize(n); demand.resize(n);
        d.assign(n, Path(n)); near.resize(n);
        for (int i = 0; i < n; ++i) {
            if (!(std::cin >> x[i] >> y[i] >> demand[i]) || demand[i] < 0 ||
                demand[i] > capacity || (i == 0 && demand[i]))
                throw std::runtime_error("Invalid coordinates or demand");
        }
        for (int i = 0; i < n; ++i) {
            for (int j = 0; j < n; ++j) {
                d[i][j] = int(std::hypot(double(x[i])-x[j], double(y[i])-y[j]) + 0.5);
                if (j && i != j) near[i].push_back(j);
            }
            std::stable_sort(near[i].begin(), near[i].end(),
                [&](int a, int b){ return d[i][a] < d[i][b]; });
        }
    }

    int load(const Path& r) const {
        int sum = 0;
        for (int v : r) sum += demand[v];
        return sum;
    }
    int cost(const Plan& p) const {
        int sum = 0;
        for (auto& r : p) {
            int last = 0;
            for (int v : r) { sum += d[last][v]; last = v; }
            sum += d[last][0];
        }
        return sum;
    }
    void validate(const Plan& p) const {
        Path seen(n);
        int count = 0;
        for (auto& r : p) {
            for (int v : r) {
                if (v <= 0 || v >= n || seen[v]++)
                    throw std::runtime_error("Invalid or repeated customer");
                ++count;
            }
            if (r.empty() || load(r) > capacity) throw std::runtime_error("Infeasible route");
        }
        if (count != n-1) throw std::runtime_error("Missing customers");
    }
};

static int node(const Path& r, int pos) {
    return unsigned(pos) < r.size() ? r[pos] : 0;
}

static void compact(Plan& p) {
    p.erase(std::remove_if(p.begin(), p.end(), [](auto& r){ return r.empty(); }), p.end());
}

struct Search {
    const Instance& g;
    const std::vector<Path>& d;
    const Settings& cfg;
    Random rng;

    Search(const Instance& instance, const Settings& settings)
        : g(instance), d(g.d), cfg(settings), rng{uint64_t(cfg.seed)} {}

    struct Gap { int cost, pos; };
    // Best insertion into a path, optionally skipping a customer for SWAP*.
    Gap gap(const Path& r, int v, int skip = -1) const {
        Gap best{std::numeric_limits<int>::max(), -1};
        int last = 0;
        for (int j = 0; j <= int(r.size()); ++j) {
            if (j == skip) continue;
            int u = node(r, j);
            int delta = d[last][v] + d[v][u] - d[last][u];
            if (delta < best.cost) best = {delta, j - (skip >= 0 && j > skip)};
            last = u;
        }
        return best;
    }
    int saved(const Path& r, int i) const {
        int a = node(r,i-1), v = r[i], b = node(r,i+1);
        return d[a][v] + d[v][b] - d[a][b];
    }

    // Cache insertion costs. Only one route changes after each assignment.
    void repair(Plan& p, Path pending) {
        rng.shuffle(pending);
        Path loads;
        for (auto& r : p) loads.push_back(g.load(r));
        struct Insertion { double score; int pos; };
        std::vector<std::vector<Insertion>> choices(g.n);
        auto refresh = [&](int j) {
            for (int v : pending) {
                Gap b = gap(p[j], v);
                double score = b.cost * (1 + cfg.noise * (2*rng.unit()-1));
                if (int(choices[v].size()) == j) choices[v].push_back({score,b.pos});
                else choices[v][j] = {score,b.pos};
            }
        };
        for (int j = 0; j < int(p.size()); ++j) refresh(j);
        while (!pending.empty()) {
            double priority = -1e100;
            int chosen = -1, dest = -1;
            for (int i = 0; i < int(pending.size()); ++i) {
                int v = pending[i], room = g.capacity - g.demand[v];
                const double standalone = 2*d[0][v];
                double best = standalone, second = standalone, third = standalone;
                int route = int(p.size());
                for (int j = 0; j < int(p.size()); ++j) {
                    if (loads[j] > room) continue;
                    double c = choices[v][j].score;
                    if (c <= best) { third = second; second = best; best = c; route = j; }
                    else if (c < second) { third = second; second = c; }
                    else if (c < third) third = c;
                }
                double value = cfg.regret == 1 ? -best :
                    second-best + (cfg.regret == 3 ? third-best : 0);
                if (value > priority) { priority = value; chosen = i; dest = route; }
            }
            int v = pending[chosen];
            pending[chosen] = pending.back(); pending.pop_back();
            if (dest == int(p.size())) {
                p.push_back({v}); loads.push_back(g.demand[v]);
            } else {
                auto& r = p[dest];
                r.insert(r.begin() + choices[v][dest].pos, v);
                loads[dest] += g.demand[v];
            }
            refresh(dest);
        }
    }

    Plan savings() {
        struct Edge { double gain; int a,b; };
        std::vector<Edge> edges;
        Path owner(g.n), loads = g.demand;
        Plan p(g.n);
        for (int a = 1; a < g.n; ++a) {
            owner[a] = a; p[a] = {a};
            for (int b = a+1; b < g.n; ++b) {
                double gain = d[0][a] + d[0][b] - d[a][b];
                edges.push_back({gain * (1 + cfg.noise * (2*rng.unit()-1)), a,b});
            }
        }
        std::sort(edges.begin(), edges.end(), [](auto& a, auto& b){ return a.gain > b.gain; });
        for (auto [gain,a,b] : edges) {
            int i = owner[a], j = owner[b];
            if (i == j || loads[i]+loads[j] > g.capacity) continue;
            auto& u = p[i]; auto& v = p[j];
            if ((u.front()!=a && u.back()!=a) || (v.front()!=b && v.back()!=b)) continue;
            if (u.front() == a) std::reverse(u.begin(), u.end());
            if (v.back() == b) std::reverse(v.begin(), v.end());
            for (int c : v) { u.push_back(c); owner[c] = i; }
            v.clear(); loads[i] += loads[j];
        }
        compact(p);
        return p;
    }

    Plan initialize() {
        if (cfg.strategy == 0) return savings();
        Path todo(g.n-1);
        std::iota(todo.begin(), todo.end(), 1);
        rng.shuffle(todo);
        Plan p;
        if (cfg.strategy == 2) { repair(p, todo); return p; }
        if (cfg.strategy == 1) {
            std::vector<double> angle(g.n);
            for (int v : todo)
                angle[v] = std::atan2(g.y[v]-g.y[0],g.x[v]-g.x[0]) + cfg.noise*(rng.unit()-0.5);
            std::sort(todo.begin(),todo.end(),[&](int a,int b){ return angle[a] < angle[b]; });
            std::rotate(todo.begin(),todo.begin()+rng.index(int(todo.size())),todo.end());
            if (rng.index(2)) std::reverse(todo.begin(),todo.end());
        }
        while (!todo.empty()) {
            Path route{todo.back()}; todo.pop_back();
            int left = g.capacity-g.demand[route.back()];
            while (true) {
                int pick = -1;
                double best = 1e100;
                for (int j = int(todo.size())-1; j >= 0; --j) {
                    int v = todo[j];
                    if (g.demand[v] > left) continue;
                    if (cfg.strategy == 1) { pick = j; break; }
                    double score = d[route.back()][v] * (1 + cfg.noise*(2*rng.unit()-1));
                    if (score < best) { best = score; pick = j; }
                }
                if (pick < 0) break;
                route.push_back(todo[pick]); left -= g.demand[todo[pick]];
                todo.erase(todo.begin()+pick);
            }
            p.push_back(std::move(route));
        }
        return p;
    }

    void perturb(Plan& p) {
        int target = std::clamp(int(std::round((g.n-1)*cfg.fraction)), 1, g.n-1);
        Path remove, owner(g.n), active(g.n);
        for (int j = 0; j < int(p.size()); ++j)
            for (int v : p[j]) owner[v] = j;
        if (cfg.destroy == 0) {
            remove.resize(g.n-1);
            std::iota(remove.begin(),remove.end(),1);
            rng.shuffle(remove); remove.resize(target);
        } else if (cfg.destroy == 1) {
            int v = 1+rng.index(g.n-1);
            remove.push_back(v);
            remove.insert(remove.end(),g.near[v].begin(),g.near[v].begin()+target-1);
        } else if (cfg.destroy == 2) {
            std::vector<double> rank(g.n);
            for (auto& r : p)
                for (int i = 0; i < int(r.size()); ++i) {
                    rank[r[i]] = saved(r,i) * (1 + cfg.noise*(2*rng.unit()-1)) + rng.unit();
                    remove.push_back(r[i]);
                }
            std::partial_sort(remove.begin(),remove.begin()+target,remove.end(),
                              [&](int a,int b){ return rank[a] > rank[b]; });
            remove.resize(target);
        } else {
            // Ruin whole routes or contiguous strings around a random anchor.
            Path used(p.size());
            int anchor = 1+rng.index(g.n-1);
            auto take = [&](int v) {
                int j = owner[v];
                if (used[j]++) return;
                auto& r = p[j];
                if (cfg.destroy == 3) remove.insert(remove.end(),r.begin(),r.end());
                else {
                    int len = std::min(target-int(remove.size()), 1+rng.index(int(r.size())));
                    int pos = int(std::find(r.begin(),r.end(),v)-r.begin());
                    int start = std::clamp(pos-rng.index(len), 0, int(r.size())-len);
                    remove.insert(remove.end(),r.begin()+start,r.begin()+start+len);
                }
            };
            take(anchor);
            for (int v : g.near[anchor]) {
                if (int(remove.size()) >= target) break;
                take(v);
            }
            // A plan with very few long routes can exhaust the available strings.
            if (int(remove.size()) < target) {
                Path rest;
                for (int v : remove) active[v] = 1;
                for (int v : g.near[anchor]) if (!active[v]) rest.push_back(v);
                rng.shuffle(rest);
                remove.insert(remove.end(),rest.begin(),rest.begin()+(target-int(remove.size())));
            }
        }
        for (int v : remove) active[v] = 1;
        for (auto& r : p)
            r.erase(std::remove_if(r.begin(),r.end(),[&](int v){ return active[v]; }),r.end());
        compact(p);
        repair(p, std::move(remove));
    }

    // Intra-route 2-opt and single-customer relocation until convergence.
    void polish(Path& r) const {
        const int m = int(r.size());
        if (m < 3) return;
        while (true) {
            int best = 0, from = -1, to = -1;
            bool reverse = false;
            for (int i = 0; i < m; ++i) {
                int a = node(r,i-1), b = r[i];
                for (int j = i+1; j < m; ++j) {
                    int c = r[j], e = node(r,j+1);
                    int delta = d[a][c] + d[b][e] - d[a][b] - d[c][e];
                    if (delta < best) { best = delta; from = i; to = j; reverse = true; }
                }
                Gap at = gap(r,b,i);
                int delta = at.cost-saved(r,i);
                if (delta < best) { best = delta; from = i; to = at.pos; reverse = false; }
            }
            if (!best) return;
            if (reverse) std::reverse(r.begin()+from,r.begin()+to+1);
            else {
                int v = r[from]; r.erase(r.begin()+from); r.insert(r.begin()+to,v);
            }
        }
    }

    // Search an entire pair of routes. Edge deltas use symmetric distances.
    bool improve(Path& a, Path& b, int loadA, int loadB) const {
        int m = int(a.size()), n = int(b.size());
        int best = 0;
        Path nextA, nextB;
        // An edge cut on each route admits two ways to reconnect to the depot.
        int prefixA = 0;
        for (int i = 0; i <= m; ++i) {
            int u = node(a,i-1), v = node(a,i), prefixB = 0;
            for (int j = 0; j <= n; ++j) {
                int w = node(b,j-1), z = node(b,j);
                int old = d[u][v]+d[w][z];
                int newLoad = prefixA+loadB-prefixB;
                int delta = d[u][z]+d[w][v]-old;
                if (delta < best && newLoad <= g.capacity && loadA+loadB-newLoad <= g.capacity) {
                    best = delta;
                    nextA.assign(a.begin(),a.begin()+i); nextA.insert(nextA.end(),b.begin()+j,b.end());
                    nextB.assign(b.begin(),b.begin()+j); nextB.insert(nextB.end(),a.begin()+i,a.end());
                }
                newLoad = prefixA+prefixB;
                delta = d[u][w]+d[v][z]-old;
                if (delta < best && newLoad <= g.capacity && loadA+loadB-newLoad <= g.capacity) {
                    best = delta;
                    nextA.assign(a.begin(),a.begin()+i); nextA.insert(nextA.end(),b.rend()-j,b.rend());
                    nextB.assign(a.rbegin(),a.rend()-i); nextB.insert(nextB.end(),b.begin()+j,b.end());
                }
                prefixB += g.demand[z];
            }
            prefixA += g.demand[v];
        }
        // Transfer or exchange short chains. Internal edges cancel in the delta.
        auto splice = [](Path& out, const Path& r, int i, int k,
                         const Path& other, int j, int l, bool flip) {
            out.assign(r.begin(),r.begin()+i);
            for (int h = 0; h < l; ++h) out.push_back(other[j+(flip ? l-1-h : h)]);
            out.insert(out.end(),r.begin()+i+k,r.end());
        };
        for (int i = 0; i <= m; ++i) {
            int beforeA = node(a,i-1), weightA = 0;
            for (int k = 0; k <= 2 && i+k <= m; ++k) {
                if (k) weightA += g.demand[a[i+k-1]];
                int afterA = node(a,i+k);
                int oldA = k ? d[beforeA][a[i]]+d[a[i+k-1]][afterA] : d[beforeA][afterA];
                for (int j = 0; j <= n; ++j) {
                    int beforeB = node(b,j-1), weightB = 0;
                    for (int l = 0; l <= 2 && j+l <= n; ++l) {
                        if (!k && !l) continue;
                        if (l) weightB += g.demand[b[j+l-1]];
                        if (loadA-weightA+weightB > g.capacity || loadB-weightB+weightA > g.capacity)
                            continue;
                        int afterB = node(b,j+l);
                        int oldB = l ? d[beforeB][b[j]]+d[b[j+l-1]][afterB] : d[beforeB][afterB];
                        if (k == 1 && l == 1) {
                            // SWAP* permits independent reinsertion positions on both routes.
                            Gap left = gap(a,b[j],i), right = gap(b,a[i],j);
                            int delta = left.cost + right.cost + d[beforeA][afterA] +
                                        d[beforeB][afterB] - oldA - oldB;
                            if (delta < best) {
                                best = delta;
                                nextA = a; nextA.erase(nextA.begin()+i);
                                nextA.insert(nextA.begin()+left.pos,b[j]);
                                nextB = b; nextB.erase(nextB.begin()+j);
                                nextB.insert(nextB.begin()+right.pos,a[i]);
                            }
                            continue;
                        }
                        int newA = l ? d[beforeA][b[j]]+d[b[j+l-1]][afterA] : d[beforeA][afterA];
                        int newB = k ? d[beforeB][a[i]]+d[a[i+k-1]][afterB] : d[beforeB][afterB];
                        bool flipA = false, flipB = false;
                        if (l == 2) {
                            int alt = d[beforeA][b[j+1]]+d[b[j]][afterA];
                            if (alt < newA) { newA = alt; flipB = true; }
                        }
                        if (k == 2) {
                            int alt = d[beforeB][a[i+1]]+d[a[i]][afterB];
                            if (alt < newB) { newB = alt; flipA = true; }
                        }
                        int delta = newA+newB-oldA-oldB;
                        if (delta < best) {
                            best = delta;
                            splice(nextA,a,i,k,b,j,l,flipB);
                            splice(nextB,b,j,l,a,i,k,flipA);
                        }
                    }
                }
            }
        }
        if (!best) return false;
        a.swap(nextA); b.swap(nextB);
        return true;
    }

    void optimize(Plan& p, const Plan* previous) {
        const int n = int(p.size());
        Path order(n), loads(n);
        std::iota(order.begin(),order.end(),0);
        rng.shuffle(order);
        for (int i : order) { polish(p[i]); loads[i] = g.load(p[i]); }
        std::vector<unsigned char> dirty(n*n,1);
        // Two routes unchanged since a local optimum need no new pair test.
        // Only accepted, locally optimized plans from this request qualify.
        if (previous) {
            Path owner(g.n);
            for (int i = 0; i < int(previous->size()); ++i)
                for (int v : (*previous)[i]) owner[v] = i;
            Path unchanged;
            for (int i = 0; i < n; ++i) {
                if (p[i] != (*previous)[owner[p[i].front()]]) continue;
                for (int j : unchanged) dirty[j*n+i] = 0;
                unchanged.push_back(i);
            }
        }
        bool changed;
        do {
            changed = false;
            for (int i : order) {
                if (p[i].empty()) continue;
                for (int j : order) {
                    if (j <= i || !dirty[i*n+j] || p[j].empty()) continue;
                    dirty[i*n+j] = 0;
                    if (!improve(p[i],p[j],loads[i],loads[j])) continue;
                    changed = true;
                    for (int v : {i,j}) {
                        polish(p[v]); loads[v] = g.load(p[v]);
                        for (int w = 0; w < n; ++w) dirty[w*n+v] = dirty[v*n+w] = 1;
                    }
                    if (p[i].empty()) break;
                }
            }
        } while (changed);
        compact(p);
    }

    static void emit(const Plan& p) {
        std::cout << '[';
        for (size_t i = 0; i < p.size(); ++i) {
            std::cout << (i ? ",[" : "[");
            for (size_t j = 0; j < p[i].size(); ++j) {
                if (j) std::cout << ',';
                std::cout << p[i][j];
            }
            std::cout << ']';
        }
        std::cout << "]\n";
    }

    void run(const Plan& input) {
        for (int cycle = 0; cycle < cfg.restarts; ++cycle) {
            int steps = cfg.starts/cfg.restarts + (cycle < cfg.starts%cfg.restarts);
            Plan current = input.empty() ? initialize() : input;
            int currentCost = g.cost(current);
            bool optimized = false;
            for (int k = 0; k < steps; ++k) {
                Plan candidate = current;
                if (k || !input.empty()) perturb(candidate);
                optimize(candidate, optimized ? &current : nullptr);
                g.validate(candidate);
                emit(candidate);
                int cost = g.cost(candidate);
                double temp = cfg.temperature * currentCost / current.size() * (1.0 - 0.9*k/steps);
                if (cost <= currentCost || (temp > 0 && rng.unit() < std::exp((currentCost-cost)/temp))) {
                    current = std::move(candidate);
                    currentCost = cost;
                    optimized = true;
                }
            }
        }
        std::cout.flush();
    }
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    try {
        Instance g;
        g.read();
        Settings s;
        while (std::cin >> s.seed) {
            int routes;
            if (!(std::cin >> s.starts >> s.strategy >> s.destroy >> s.fraction >> s.regret
                           >> s.noise >> s.temperature >> s.restarts >> routes) ||
                s.starts < 1 || s.restarts < 1 || s.restarts > s.starts ||
                s.strategy < 0 || s.strategy > 3 || s.destroy < 0 || s.destroy > 4 ||
                s.regret < 1 || s.regret > 3 || routes < 0 || routes >= g.n)
                throw std::runtime_error("Invalid search request");
            Plan p(routes);
            for (auto& r : p) {
                int len;
                if (!(std::cin >> len) || len < 1 || len >= g.n)
                    throw std::runtime_error("Invalid route length");
                r.resize(len);
                for (int& v : r)
                    if (!(std::cin >> v)) throw std::runtime_error("Truncated route");
            }
            if (routes) g.validate(p);
            Search(g,s).run(p);
        }
        if (!std::cin.eof()) throw std::runtime_error("Invalid seed");
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
