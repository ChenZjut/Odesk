#include "desktop/view.hpp"
#include "apps/offer.hpp"
#include <stdio.h>

int main(int argc, char** argv) {
    if (argc > 1) return odesk::offer(odesk::wire::Role::desktop, argc, argv);
    const odesk::View initial;
    printf("Odesk 1.0 dev | desktop | %s\n", odesk::describe(initial));
    return initial.can_control() ? 1 : 0;
}
