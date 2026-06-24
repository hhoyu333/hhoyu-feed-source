// itk_nerve_canal.cpp - Stub for future nerve canal detection
// Will implement tubular structure detection using Hessian/vesselness filters.

#include "itk_nerve_canal.hpp"

#include <cstring>

namespace {

char* copy_error(const char* message) {
    const auto size = std::strlen(message) + 1;
    auto* result = new char[size];
    std::memcpy(result, message, size);
    return result;
}

} // namespace

extern "C" {

HhoyuNerveCanals* itk_detect_nerve_canals(
    const int16_t*,
    const int[3],
    const double[3],
    const HhoyuPoint3D*,
    int
) {
    auto* canals = new HhoyuNerveCanals{};
    std::strncpy(canals->left.side, "left", sizeof(canals->left.side) - 1);
    std::strncpy(canals->right.side, "right", sizeof(canals->right.side) - 1);
    canals->error = copy_error("Nerve canal detection is not implemented");
    return canals;
}

void itk_free_nerve_canals(HhoyuNerveCanals* canals) {
    if (!canals) return;
    delete[] canals->left.points;
    delete[] canals->left.error;
    delete[] canals->right.points;
    delete[] canals->right.error;
    delete[] canals->error;
    delete canals;
}

} // extern "C"
