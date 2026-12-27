// Isolated test helper. No network-facing interface, credentials or logs on disk.
#include <juice/juice.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    char secret[40];
    if (!fgets(secret, sizeof(secret), stdin) || strspn(secret, "0123456789abcdef") != 36)
        return 1;
    secret[36] = 0;
    juice_server_credentials_t credentials = {"odesk", secret, 8};
    juice_server_config_t config = {0};
    config.credentials = &credentials;
    config.credentials_count = 1;
    config.max_allocations = 8;
    config.max_peers = 8;
    config.bind_address = config.external_address = "127.0.0.1";
    config.realm = "odesk-test";
    juice_set_log_level(JUICE_LOG_LEVEL_NONE);
    juice_server_t *server = juice_server_create(&config);
    if (!server) return 2;
    printf("%u\n", (unsigned)juice_server_get_port(server));
    fflush(stdout);
    getchar();
    juice_server_destroy(server);
    return 0;
}
