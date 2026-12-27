// The model kept loaded, one line in and one line out:
//   chat <weights> <temperature> <top-k> <penalty> <seed>
//   read <pos> <id>            run one token, without word scores     -> ok
//   next <pos> <id> [<id>...]  run one token and pick the next; the
//                              listed ids are made less likely        -> <id>
// Anything else is answered with "bad". The caller decides what is read again,
// when a reply ends and when to stop. End of input ends the program.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "gpt2.hpp"

int main(int argc, char** argv) {
    if (argc != 6) return 2;
    GPT2 m;
    m.load(argv[1]);
    const float temperature = std::atof(argv[2]);
    const int top_k = std::atoi(argv[3]);
    const float penalty = std::atof(argv[4]);
    std::mt19937 rng(std::strtoul(argv[5], nullptr, 10));
    const int V = m.cfg.V;
    if (top_k < 1 || top_k > V || !(penalty > 0)) return 2;
    std::vector<float> logits(V);
    std::vector<int> order(V), seen;
    std::printf("ready %d %d\n", V, m.cfg.max_T);
    std::fflush(stdout);

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string command;
        int pos = -1, id = -1;
        in >> command >> pos >> id;
        bool ok = in && pos >= 0 && pos < m.cfg.max_T && id >= 0 && id < V;
        seen.clear();
        // A number too big for an int fails to be read, and is bad too.
        while (ok && !(in >> std::ws).eof()) {
            int other = -1;
            ok = in >> other && other >= 0 && other < V;
            seen.push_back(other);
        }
        if (ok && command == "read" && seen.empty()) {
            // Nobody reads the word scores here: with no words lm_head has
            // nothing to do, and a token is read in two thirds of the time.
            m.cfg.V = 0;
            m.forward_step(id, pos, logits.data());
            m.cfg.V = V;
            std::printf("ok\n");
        } else if (ok && command == "next") {
            m.forward_step(id, pos, logits.data());
            for (int s : seen) logits[s] = logits[s] > 0 ? logits[s] / penalty : logits[s] * penalty;
            int pick;
            if (temperature <= 0) {
                pick = int(std::max_element(logits.begin(), logits.end()) - logits.begin());
            } else {
                for (int i = 0; i < V; i++) order[i] = i;
                std::partial_sort(order.begin(), order.begin() + top_k, order.end(),
                                  [&](int a, int b) { return logits[a] > logits[b]; });
                std::vector<double> weights(top_k);
                for (int i = 0; i < top_k; i++)
                    weights[i] = std::exp((logits[order[i]] - logits[order[0]]) / temperature);
                pick = order[std::discrete_distribution<int>(weights.begin(), weights.end())(rng)];
            }
            std::printf("%d\n", pick);
        } else {
            std::printf("bad\n");
        }
        std::fflush(stdout);
    }
}
