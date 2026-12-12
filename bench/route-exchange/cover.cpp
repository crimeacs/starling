// Bounded exact-cover search over routes, guided by a fractional assignment.
// No goodness claim for a result beyond its checked integer cost.
#include <algorithm>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <vector>

struct Column {
    std::vector<int> customers;
    int cost;
    double weight, slack;
};

struct Search {
    int n, limit, incumbent, visited = 0;
    double lower;
    std::vector<Column> routes;
    std::vector<std::vector<int>> choices;
    std::vector<int> blocked, available, stack, best;
    std::vector<bool> covered;

    void mark(int id, bool take) {
        for (int v : routes[id].customers) {
            covered[v] = take;
            for (int j : choices[v]) {
                // A route conflicting at several customers is removed only once.
                if (take ? blocked[j]++ == 0 : --blocked[j] == 0)
                    for (int u : routes[j].customers) available[u] += take ? -1 : 1;
            }
        }
    }

    void dfs(int cost, double bound) {
        if (visited++ >= limit || bound > incumbent - .999) return;
        int v = 0;
        for (int i = 1; i <= n; ++i)
            if (!covered[i] && (!v || available[i] < available[v])) v = i;
        if (!v) {
            if (cost < incumbent) { best = stack; incumbent = cost; }
            return;
        }
        for (int id : choices[v]) {
            if (visited >= limit || bound > incumbent - .999) return;
            if (blocked[id] || bound + routes[id].slack > incumbent - .999) continue;
            mark(id, true);
            stack.push_back(id);
            dfs(cost + routes[id].cost, bound + routes[id].slack);
            stack.pop_back();
            mark(id, false);
        }
    }

    void solve() {
        int count;
        if (!(std::cin >> n >> limit >> incumbent >> lower >> count) ||
            n < 1 || n > 1000 || limit < 1 || count < 1 || count > 200000)
            throw std::runtime_error("Bad problem header");
        routes.resize(count);
        choices.resize(n+1);
        covered.resize(n+1);
        blocked.resize(count);
        available.resize(n+1);
        for (int id = 0; id < count; ++id) {
            auto& r = routes[id];
            int len;
            if (!(std::cin >> r.cost >> r.weight >> r.slack >> len) || len < 1 || len > n)
                throw std::runtime_error("Bad column header");
            r.customers.resize(len);
            for (int& v : r.customers) {
                if (!(std::cin >> v) || v < 1 || v > n) throw std::runtime_error("Bad customer");
                choices[v].push_back(id);
                ++available[v];
            }
        }
        for (auto& ids : choices) {
            std::stable_sort(ids.begin(), ids.end(), [&](int a, int b) {
                if (routes[a].weight != routes[b].weight) return routes[a].weight > routes[b].weight;
                return routes[a].slack < routes[b].slack;
            });
        }
        dfs(0, lower);
        for (int id : best) std::cout << id << ' ';
        std::cout << '\n';
    }
};

int main() {
    std::ios::sync_with_stdio(false);
    try { Search().solve(); }
    catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 1; }
    return 0;
}
