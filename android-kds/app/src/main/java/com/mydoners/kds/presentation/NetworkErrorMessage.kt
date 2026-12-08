package com.mydoners.kds.presentation

import com.mydoners.kds.core.DataError

fun DataError.Network.toUserMessage(): String = when (this) {
    DataError.Network.MISSING_DEVICE_API_KEY ->
        "KDS qurilma API kaliti sozlanmagan. APKni deviceApiKey bilan qayta yig'ing."
    DataError.Network.UNAUTHORIZED ->
        "KDS qurilma API kaliti server tomonidan rad etildi."
    DataError.Network.FORBIDDEN -> "Bu amal KDS qurilmasi uchun ruxsat etilmagan."
    DataError.Network.NO_INTERNET -> "Serverga ulanib bo'lmadi. Tarmoqni tekshiring."
    DataError.Network.REQUEST_TIMEOUT -> "Server javob bermadi. Qayta urinib ko'ring."
    DataError.Network.NOT_FOUND -> "So'ralgan ma'lumot topilmadi."
    DataError.Network.CONFLICT -> "Buyurtma holati allaqachon o'zgargan."
    DataError.Network.SERVER_ERROR -> "Serverda xatolik yuz berdi."
    DataError.Network.SERIALIZATION -> "Server javobini o'qib bo'lmadi."
    DataError.Network.UNKNOWN -> "Noma'lum tarmoq xatosi yuz berdi."
}
