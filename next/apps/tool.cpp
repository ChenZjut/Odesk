#include "apps/offer.hpp"

int main(int argc, char** argv) {
    return odesk::offer(odesk::wire::Role::tool, argc, argv);
}
