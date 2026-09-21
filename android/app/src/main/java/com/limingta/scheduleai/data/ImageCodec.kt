package com.limingta.scheduleai.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import java.io.ByteArrayOutputStream

// 图片 → 生成接口的 data URL：服务端上限 11MB（base64 串），
// 实际压到最长边 1600 / JPEG 80（通常 200-500KB，兼顾视觉链识别精度与上传速度）
object ImageCodec {
    private const val MAX_EDGE = 1600
    private const val JPEG_QUALITY = 80
    private const val MAX_DATA_URL_LEN = 10_500_000

    class ImageTooLargeException : Exception("图片过大，请换一张或裁剪后再试")

    // 返回 dataUrl + 预览 Bitmap（解码一次两用）
    fun uriToDataUrl(context: Context, uri: Uri): Pair<String, Bitmap> {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, bounds)
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw NetException("无法读取这张图片")
        }
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= MAX_EDGE || bounds.outHeight / (sample * 2) >= MAX_EDGE) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, opts)
        } ?: throw NetException("无法读取这张图片")

        // inSampleSize 是 2 的幂，可能没压到位，再精确缩放一次
        val bitmap = if (decoded.width > MAX_EDGE || decoded.height > MAX_EDGE) {
            val scale = MAX_EDGE.toFloat() / maxOf(decoded.width, decoded.height)
            Bitmap.createScaledBitmap(
                decoded,
                (decoded.width * scale).toInt(),
                (decoded.height * scale).toInt(),
                true,
            )
        } else {
            decoded
        }

        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
        val dataUrl = "data:image/jpeg;base64," +
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        if (dataUrl.length > MAX_DATA_URL_LEN) throw ImageTooLargeException()
        return dataUrl to bitmap
    }
}
