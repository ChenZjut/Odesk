#pragma once
#include <stdint.h>
#include <stdio.h>
namespace odesk::screen {
inline constexpr unsigned scene_hint=1u<<27;
inline constexpr unsigned game_hint=1u<<26;
enum class Scene : uint8_t { office, performance, game };
enum class Feedback : uint8_t { applied, refused, snapshot, sample };
enum class Limit : uint8_t { none, relay, device, queue, display, background, idle, budget, suspended, density };
enum class Pending : uint8_t { ready, waiting, sending, checking, unknown, refused };
struct Effect {
    // Revision is the last *applied* Q, serial orders snapshots and measurements.
    unsigned revision=0, serial=0, bps=0, target=0, capture=0;
    Scene scene=Scene::office;
    Limit limit=Limit::none;
    bool valid() const {
        return serial && scene<=Scene::game && limit<=Limit::density &&
            bps<=2200000 && target<=(scene==Scene::game ? 120u : 60u) && capture<=target;
    }
};
struct PictureMenu {
    bool supported=false, persistent=false, remember=false, clear=false, retry=false;
    unsigned change=0;
    Scene selected=Scene::office;
    Pending state=Pending::ready;
    Effect confirmed{};
    void choose(Scene value) { selected=value; ++change; }
    void describe(char (&text)[256],bool measured,unsigned fps) const {
        static constexpr const char* names[]={"普通办公","性能办公","游戏性能"};
        static constexpr const char* limits[]={"","中继","设备","排队","显示端","后台","静止","带宽","暂停","高 DPI"};
        static constexpr const char* status[]={"","等待能力","正在申请","核实中","待确认","申请被拒"};
        const auto& v=confirmed;
        char actual[48]="等待采样";
        if (measured) snprintf(actual,sizeof(actual),"呈现 %u fps",fps);
        const bool pending=state!=Pending::ready && state!=Pending::refused;
        if (!v.serial) snprintf(text,sizeof(text),"%s · %s",names[unsigned(selected)],
            state==Pending::ready ? "等待确认" : status[unsigned(state)]);
        else snprintf(text,sizeof(text),"%s%s%s已确认 %s · 目标 %u fps · %s · 预算 %u kbps %s",
            status[unsigned(state)],pending ? names[unsigned(selected)] : "",state==Pending::ready ? "" : " · ",
            names[unsigned(v.scene)],v.target,actual,v.bps/1000,limits[unsigned(v.limit)]);
    }
};
} // namespace odesk::screen
