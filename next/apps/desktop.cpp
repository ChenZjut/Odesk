#include "desktop/view.hpp"
#include <stdio.h>

int main() {
    const odesk::View initial;
    printf("Odesk 1.0 dev | desktop | %s\n", odesk::describe(initial));
    return initial.can_control() ? 1 : 0;
}
