import {
    CheckOutlined,
    CloudUploadOutlined,
    CopyOutlined,
    LoadingOutlined,
    VideoCameraAddOutlined,
} from '@ant-design/icons'
import {
    Button,
    Input,
    Progress,
    Upload,
    UploadFile,
    message,
    notification,
} from 'antd'
import { Part } from 'cos-js-sdk-v5'
import dayjs from 'dayjs'
import React, { useEffect, useState } from 'react'
import { completeUpload, initUpload, uploadFile } from '../../utils/cos'
import './index.less'

enum UPLOAD_STATUS {
    NOT_START,
    UPLOADING,
    UPLOADED,
    FAILED,
}

const VIDEO_EXT_REG = /\.(mp4|mov|m4v|mkv|avi|webm|3gp|hevc|ts|mts|m2ts|wmv|flv)$/i
const IMAGE_EXT_REG = /\.(jpe?g|png|gif|webp|heic|heif|bmp|svg|raw|dng|tiff?)$/i

const isVideoFile = (file: Pick<File, 'type' | 'name'>) => {
    if (file.type?.startsWith('video/')) return true
    if (!file.type || file.type === 'application/octet-stream') {
        return VIDEO_EXT_REG.test(file.name || '')
    }
    return false
}

const isImageFile = (file: Pick<File, 'type' | 'name'>) => {
    if (file.type?.startsWith('image/')) return true
    if (!file.type || file.type === 'application/octet-stream') {
        return IMAGE_EXT_REG.test(file.name || '')
    }
    return false
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const uploadChunkWithRetry = async (
    key: string,
    uploadId: string,
    partNumber: number,
    chunk: Blob,
    maxRetries = 3,
) => {
    let lastError: unknown
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            return await uploadFile(key, uploadId, partNumber, chunk)
        } catch (err) {
            lastError = err
            if (attempt < maxRetries) {
                await sleep(1000 * attempt)
            }
        }
    }
    throw lastError
}

export default () => {
    const [fileList, setFileList] = useState<UploadFile<any>[]>([])
    const [name, setName] = useState<string>('')
    const [progress, setProgress] = useState(0)
    const [uploadingStatus, setUploadingStatus] = useState(
        UPLOAD_STATUS.NOT_START,
    )
    const [bandWidth, setBandWidth] = useState(0)
    const [isWeChat, setIsWeChat] = useState(false)
    const [showWxOverlay, setShowWxOverlay] = useState(false)
    const [copied, setCopied] = useState(false)

    const isUploading = uploadingStatus === UPLOAD_STATUS.UPLOADING
    const unableToEdit =
        isUploading || uploadingStatus === UPLOAD_STATUS.UPLOADED

    const [api, contextHolder] = notification.useNotification()

    useEffect(() => {
        if (typeof window !== 'undefined') {
            const ua = window.navigator.userAgent.toLowerCase()
            const isWxUA = /micromessenger/i.test(ua)
            const isDebug = /[?&](wx|wx_debug)=1/.test(window.location.search)
            if (isWxUA || isDebug) {
                setIsWeChat(true)
            }
        }
    }, [])

    useEffect(() => {
        if (showWxOverlay) {
            document.body.style.overflow = 'hidden'
        } else {
            document.body.style.overflow = ''
        }
        return () => {
            document.body.style.overflow = ''
        }
    }, [showWxOverlay])

    const handleCopyLink = () => {
        if (typeof window === 'undefined') return
        const url = window.location.href
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard
                .writeText(url)
                .then(() => {
                    setCopied(true)
                    message.success('链接已复制，请在浏览器中打开')
                    setTimeout(() => setCopied(false), 3000)
                })
                .catch(() => {
                    fallbackCopy(url)
                })
        } else {
            fallbackCopy(url)
        }
    }

    const fallbackCopy = (text: string) => {
        let textArea: HTMLTextAreaElement | null = null
        try {
            textArea = document.createElement('textarea')
            textArea.value = text
            textArea.style.position = 'fixed'
            textArea.style.top = '0'
            textArea.style.left = '0'
            textArea.style.opacity = '0'
            document.body.appendChild(textArea)
            textArea.focus()
            textArea.select()
            const ok = document.execCommand('copy')
            if (ok) {
                setCopied(true)
                message.success('链接已复制，请在浏览器中打开')
                setTimeout(() => setCopied(false), 3000)
            } else {
                message.error('复制失败，请点击右上角【···】并在浏览器中打开')
            }
        } catch (err) {
            message.error('复制失败，请点击右上角【···】并在浏览器中打开')
        } finally {
            if (textArea && textArea.parentNode) {
                textArea.parentNode.removeChild(textArea)
            }
        }
    }

    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (!isUploading) {
                return
            }

            e.preventDefault()
            e.returnValue = ''
        }

        window.addEventListener('beforeunload', handleBeforeUnload)

        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload)
        }
    }, [isUploading])

    useEffect(() => {
        if (!isUploading || typeof navigator === 'undefined') {
            return
        }

        const wakeLockApi = (navigator as Navigator & {
            wakeLock?: {
                request: (type: 'screen') => Promise<{ release: () => Promise<void> }>
            }
        }).wakeLock

        if (!wakeLockApi) {
            return
        }

        let sentinel: { release: () => Promise<void> } | null = null
        let active = true

        const requestWakeLock = async () => {
            try {
                const lock = await wakeLockApi.request('screen')
                if (active) {
                    sentinel = lock
                } else {
                    await lock.release()
                }
            } catch (err) {
                // 部分浏览器/低电量模式不支持 Wake Lock，忽略即可
            }
        }

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                requestWakeLock()
            }
        }

        requestWakeLock()
        document.addEventListener('visibilitychange', handleVisibilityChange)

        return () => {
            active = false
            document.removeEventListener(
                'visibilitychange',
                handleVisibilityChange,
            )
            if (sentinel) {
                sentinel.release().catch(() => {})
            }
        }
    }, [isUploading])

    const beforeUpload = (file: File) => {
        if (!isVideoFile(file) && !isImageFile(file)) {
            api['error']({
                message: '只支持上传视频或图片',
            })

            return Upload.LIST_IGNORE
        }

        if (file.size <= 0) {
            api['error']({
                message: '不能上传空文件',
            })

            return Upload.LIST_IGNORE
        }

        if (fileList.some((f) => f.name === file.name)) {
            api['error']({
                message: '已存在同名文件',
            })

            return Upload.LIST_IGNORE
        }

        return false
    }

    const parseThumbnail = (file: UploadFile) => {
        const originFile = file.originFileObj
        if (!originFile) return

        const targetUid = file.uid
        const videoURL = URL.createObjectURL(originFile)
        const video = document.createElement('video')
        let cleaned = false

        const cleanup = () => {
            if (cleaned) return
            cleaned = true
            clearTimeout(timer)
            video.removeEventListener('loadedmetadata', handleLoadedMetadata)
            video.removeEventListener('seeked', handleSeeked)
            video.removeEventListener('error', cleanup)
            video.src = ''
            URL.revokeObjectURL(videoURL)
        }

        const handleSeeked = () => {
            try {
                if (video.videoWidth > 0 && video.videoHeight > 0) {
                    const canvas = document.createElement('canvas')
                    canvas.width = video.videoWidth
                    canvas.height = video.videoHeight
                    const ctx = canvas.getContext('2d')
                    if (ctx) {
                        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
                        const imageSrc = canvas.toDataURL('image/jpeg', 0.8)
                        setFileList((prev) =>
                            prev.map((item) =>
                                item.uid === targetUid
                                    ? { ...item, thumbUrl: imageSrc }
                                    : item,
                            ),
                        )
                    }
                }
            } catch (err) {
                // 缩略图生成失败不影响文件添加和上传
            } finally {
                cleanup()
            }
        }

        const handleLoadedMetadata = () => {
            try {
                const seekTime =
                    Number.isFinite(video.duration) && video.duration > 0
                        ? Math.min(1, video.duration / 2)
                        : 0
                video.currentTime = seekTime
            } catch (err) {
                cleanup()
            }
        }

        const timer = window.setTimeout(cleanup, 5000)

        video.muted = true
        video.playsInline = true
        video.preload = 'metadata'
        video.addEventListener('loadedmetadata', handleLoadedMetadata)
        video.addEventListener('seeked', handleSeeked)
        video.addEventListener('error', cleanup)
        video.src = videoURL
        video.load()
    }

    const hasFileSelected = fileList.length > 0

    const startUpload = async () => {
        if (isUploading) return

        if (isWeChat) {
            setShowWxOverlay(true)
            return
        }

        const trimmedName = name.trim()
        if (!trimmedName || !hasFileSelected) {
            api['error']({
                message:
                    (trimmedName ? trimmedName + ', 请' : '请先输入姓名并') +
                    '至少选择一个要上传的文件',
            })

            return
        }

        const validFiles = fileList.filter((f) => !!f.originFileObj)
        const totalSize = validFiles.reduce(
            (sum, f) => sum + (f.originFileObj?.size || f.size || 0),
            0,
        )

        if (validFiles.length === 0 || totalSize <= 0) {
            api['error']({
                message: '所选文件无效或为空，请重新选择',
            })
            return
        }

        setUploadingStatus(UPLOAD_STATUS.UPLOADING)
        setProgress(0)
        setBandWidth(0)

        let uploadedChunkSize = 0
        const safeName = trimmedName.replace(/[\\/]/g, '_')

        try {
            for (const f of validFiles) {
                const fileToUpload = f.originFileObj as File
                const safeFileName = fileToUpload.name.replace(/[\\/]/g, '_')
                const key = `${safeName}_${dayjs().unix()}_${safeFileName}`

                // COS 分片上限 10000 片：常规文件 2MB/片以保证进度平滑，超大文件自动放大分片
                const chunkSize = Math.max(
                    1024 * 1024 * 2,
                    Math.ceil(fileToUpload.size / 9000),
                )
                const totalChunks = Math.ceil(fileToUpload.size / chunkSize)

                console.log(
                    `File name: ${key}, size: ${fileToUpload.size}, total chunks: ${totalChunks}`,
                )

                const resOfUploadInit = await initUpload(key)
                const { UploadId: uploadId } = resOfUploadInit

                const uploadedChunkList: Part[] = []
                for (
                    let currentChunk = 0;
                    currentChunk < totalChunks;
                    currentChunk++
                ) {
                    const startTime = performance.now()

                    const partNumber = currentChunk + 1
                    const start = currentChunk * chunkSize
                    const end = Math.min(start + chunkSize, fileToUpload.size)
                    const chunk = fileToUpload.slice(start, end)

                    const uploadRes = await uploadChunkWithRetry(
                        key,
                        uploadId,
                        partNumber,
                        chunk,
                    )
                    uploadedChunkList.push({
                        PartNumber: partNumber,
                        ETag: uploadRes.ETag,
                    })

                    uploadedChunkSize += chunk.size
                    const percent = Math.min(
                        99,
                        Math.floor((uploadedChunkSize / totalSize) * 100),
                    )
                    setProgress(percent)

                    const elapsedSeconds = (performance.now() - startTime) / 1000
                    if (elapsedSeconds > 0) {
                        setBandWidth(
                            chunk.size / (1024 * 1024) / elapsedSeconds,
                        )
                    }
                }

                uploadedChunkList.sort((a, b) => a.PartNumber - b.PartNumber)
                await completeUpload(key, uploadId, uploadedChunkList)
            }

            setProgress(100)
            setUploadingStatus(UPLOAD_STATUS.UPLOADED)
            api['success']({
                message: '上传成功',
            })
        } catch (e) {
            console.error('Upload failed:', e)
            setUploadingStatus(UPLOAD_STATUS.FAILED)
            api['error']({
                message: '上传失败',
                description: '请再次尝试，如多次失败请联系管理员',
            })
        } finally {
            setBandWidth(0)
        }
    }

    let uploadBtnText = '开始上传'
    switch (uploadingStatus) {
        case UPLOAD_STATUS.UPLOADING:
            uploadBtnText = '上传中'
            break
        case UPLOAD_STATUS.UPLOADED:
            uploadBtnText = '上传成功'
            break
        case UPLOAD_STATUS.FAILED:
            uploadBtnText = '重新上传'
            break
    }

    return (
        <div
            className={`upload-wrapper${unableToEdit ? ' unableToEdit' : ''}`}
        >
            {contextHolder}

            {showWxOverlay && (
                <div
                    className="wx-guide-overlay"
                    onClick={() => setShowWxOverlay(false)}
                >
                    <div
                        className="wx-guide-arrow-box"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="wx-arrow-text">
                            点击右上角 <strong>···</strong>
                            <br />
                            选择 <strong>在浏览器打开</strong>
                        </div>
                        <svg
                            className="wx-arrow-svg"
                            viewBox="0 0 60 60"
                            fill="none"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path
                                d="M 8 52 C 20 52, 46 42, 48 14"
                                stroke="#ffffff"
                                strokeWidth="3.5"
                                strokeLinecap="round"
                            />
                            <path
                                d="M 32 20 L 48 10 L 56 26"
                                stroke="#ffffff"
                                strokeWidth="3.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        </svg>
                    </div>

                    <div
                        className="wx-guide-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="wx-guide-desc">
                            微信上传会压缩视频画质
                            <br />
                            请使用手机浏览器打开
                        </div>
                        <Button
                            type="primary"
                            icon={
                                copied ? <CheckOutlined /> : <CopyOutlined />
                            }
                            className="wx-copy-btn"
                            onClick={handleCopyLink}
                        >
                            {copied ? '已复制' : '复制链接'}
                        </Button>
                        <Button
                            type="link"
                            className="wx-close-btn"
                            onClick={() => setShowWxOverlay(false)}
                        >
                            返回继续浏览
                        </Button>
                    </div>
                </div>
            )}

            <span className="nameInputWrapper">
                姓名：
                <Input
                    className="nameInput"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={unableToEdit}
                    maxLength={5}
                />
            </span>
            <Button
                className={'uploadBtn'}
                type="primary"
                icon={
                    isUploading ? <LoadingOutlined /> : <CloudUploadOutlined />
                }
                onClick={startUpload}
                disabled={unableToEdit}
            >
                {uploadBtnText}
            </Button>
            <Upload
                // multiple // 需要改下面生成缩略图的逻辑
                accept="video/*, image/*"
                listType={'picture'}
                disabled={unableToEdit}
                openFileDialogOnClick={!isWeChat}
                beforeUpload={beforeUpload}
                fileList={fileList}
                onChange={({ file, fileList: nextFileList }) => {
                    if (unableToEdit) {
                        api['error']({
                            message: '视频上传中或已上传，无法删除',
                        })
                        return
                    }

                    setUploadingStatus(UPLOAD_STATUS.NOT_START)
                    setProgress(0)
                    setBandWidth(0)
                    setFileList(nextFileList)

                    if (file.status !== 'removed') {
                        const targetFile = nextFileList.find(
                            (f) => f.uid === file.uid,
                        )
                        if (
                            targetFile?.originFileObj &&
                            isVideoFile(targetFile.originFileObj)
                        ) {
                            parseThumbnail(targetFile)
                        }
                    }
                }}
            >
                <Button
                    icon={<VideoCameraAddOutlined />}
                    disabled={unableToEdit}
                    onClick={() => {
                        if (isWeChat) {
                            setShowWxOverlay(true)
                        }
                    }}
                >
                    选择文件
                </Button>
            </Upload>
            {uploadingStatus !== UPLOAD_STATUS.NOT_START && (
                <div className="progressAndSpeedWrapper">
                    <Progress percent={progress} />
                    <span className="speed">
                        上传速度：{bandWidth.toFixed(2)} MB/s
                    </span>
                </div>
            )}
        </div>
    )
}
