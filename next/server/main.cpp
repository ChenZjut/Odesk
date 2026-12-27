#include "signaling/login.hpp"
#include <stdio.h>

int main() {
    // The listener comes in 04C. No unauthenticated session on a fresh service.
    odesk::signaling::Login login;
    if (login.finish({}, 0)) return 1;
    puts("Odesk 1.0 dev | server | offline");
    return 0;
}
