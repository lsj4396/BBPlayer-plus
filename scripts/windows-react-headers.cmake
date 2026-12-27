# Gradle transforms 的绝对路径加上 React Native 多层头文件目录，
# 会超过 Windows Ninja 1.10 能处理的 260 字符。仅缩短当前目标的头文件目录。
if(WIN32 OR CMAKE_HOST_WIN32)
    get_target_property(rn_headers ReactAndroid::reactnative INTERFACE_INCLUDE_DIRECTORIES)
    if(IS_DIRECTORY "${rn_headers}")
        string(MD5 header_key "${rn_headers}")
        string(SUBSTRING "${header_key}" 0 8 header_key)
        set(short_headers "${CMAKE_BINARY_DIR}/rn-${header_key}")
        file(COPY "${rn_headers}/" DESTINATION "${short_headers}")
        set_property(TARGET ReactAndroid::reactnative PROPERTY INTERFACE_INCLUDE_DIRECTORIES "${short_headers}")
    endif()
endif()
